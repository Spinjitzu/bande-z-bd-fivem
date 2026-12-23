import cors from 'cors'
import dotenv from 'dotenv'
import express from 'express'
import { createServer } from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import { Server } from 'socket.io'
import {
	decryptWithKey,
	deriveKeyFromToken,
	deriveProbeKeyFromToken,
	encryptWithKey,
	isSecureEnvelope,
	newId,
	sessionKeyFromBase64,
	type SecureEnvelope,
} from './session-crypto.js'
import {
	decryptAuthedBody,
	encryptAuthedJson,
} from './http-crypto.js'
import {
	csrfGuard,
	originGuard,
	panelOrigin,
	parseCookieHeader,
	rateLimit,
	sanitizeText,
	securityHeaders,
	SESSION_COOKIE,
	sessionFingerprintOk,
	sessionTokenFromRequest,
} from './security.js'
import { denySensitivePaths } from './deny-public.js'
import { panelDistDir, payloadsDir, templatesDir } from './private-files.js'
import {
	findServerById,
	findServerByToken,
	findSession,
	findUserByHash,
	isRevokedHandshake,
	mutateStore,
	revokeAndDeleteServer,
	userCanAccessServer,
} from './store.js'
import { identitySecret, registerHttpApi } from './http-api.js'

dotenv.config()

const PORT = Number(process.env.PORT || 3099)
const IS_PROD = process.env.NODE_ENV === 'production'

function assertProdConfig() {
	if (!IS_PROD) return
	const secret = process.env.HUB_IDENTITY_SECRET || ''
	if (secret.length < 24 || secret === 'change-me-in-production') {
		console.error('[hub] HUB_IDENTITY_SECRET is required in production')
		process.exit(1)
	}
	if (!process.env.PANEL_ORIGIN) {
		console.error('[hub] PANEL_ORIGIN is required in production')
		process.exit(1)
	}
	if (!process.env.PUBLIC_HUB_URL) {
		console.error('[hub] PUBLIC_HUB_URL is required in production')
		process.exit(1)
	}
}

assertProdConfig()

interface ClientEvent {
	ts: number
	type: string
	data: unknown
}

interface ClientRecord {
	clientId: string
	resource: string
	serverName: string
	ownerId: string
	connectedAt: number
	online: boolean
	hostIp: string
	info: Record<string, unknown> | null
	players: unknown[]
	resources: unknown[]
	events: ClientEvent[]
	infectedResources: { name: string; kind: string }[]
}

const clients = new Map<string, ClientRecord>()
const destroying = new Set<string>()
const MAX_EVENTS = 200

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(denySensitivePaths)
app.use(securityHeaders)
app.use(
	cors({
		origin: panelOrigin(),
		credentials: true,
		exposedHeaders: ['X-Bz-Enc'],
	})
)
app.use(express.json({ limit: '2mb' }))
app.use(originGuard)
app.use(csrfGuard)
app.use(
	rateLimit({
		windowMs: 60_000,
		max: 180,
		prefix: 'api',
	})
)
app.use(decryptAuthedBody)
app.use(encryptAuthedJson)
registerHttpApi(app)

const httpServer = createServer(app)
const io = new Server(httpServer, {
	cors: {
		origin: panelOrigin(),
		methods: ['GET', 'POST'],
		credentials: true,
	},
	connectTimeout: 15_000,
	maxHttpBufferSize: 4e6,
})

const bridge = io.of('/bridge')

function roomFor(clientId: string) {
	return `client:${clientId}`
}

function peerIp(socket: { handshake: { address?: string; headers: Record<string, unknown> } }) {
	const forwarded = socket.handshake.headers['x-forwarded-for']
	let raw = ''
	if (typeof forwarded === 'string' && forwarded.trim()) {
		raw = forwarded.split(',')[0].trim()
	} else {
		raw = String(socket.handshake.address || '')
	}
	if (raw.startsWith('::ffff:')) raw = raw.slice(7)
	return raw.slice(0, 64)
}

function publicClient(record: ClientRecord) {
	return {
		clientId: record.clientId,
		resource: record.resource,
		serverName: record.serverName,
		connectedAt: record.connectedAt,
		online: record.online,
		hostIp: record.hostIp,
		info: record.info,
		playerCount: record.players.length,
		resourceCount: record.resources.length,
		ownerId: record.ownerId,
		infectedResources: record.infectedResources,
		installedPayloadVersion:
			typeof record.info?.payloadVersion === 'string'
				? record.info.payloadVersion
				: null,
	}
}

function pushEvent(record: ClientRecord, type: string, data: unknown) {
	record.events.unshift({ ts: Date.now(), type, data })
	if (record.events.length > MAX_EVENTS) {
		record.events.length = MAX_EVENTS
	}
}

function mergePayload(
	record: ClientRecord,
	payload: {
		type?: string
		data?: Record<string, unknown>
	}
) {
	const type = payload?.type
	const data = payload?.data ?? {}

	if (type === 'server:init' && data) {
		if (data.info) {
			const info = {
				...(data.info as Record<string, unknown>),
			}
			const envelope = info.ioProbe
			if (isSecureEnvelope(envelope)) {
				const server = findServerById(record.clientId)
				if (server) {
					const key = deriveProbeKeyFromToken(server.connectToken)
					const plain = decryptWithKey(key, envelope)
					if (plain) {
						try {
							info.ioProbe = JSON.parse(plain)
						} catch {
							delete info.ioProbe
						}
					}
				}
			}
			record.info = info
			const sn = info.serverName
			if (typeof sn === 'string' && sn) record.serverName = sn
			const infected = info.infectedResources
			if (Array.isArray(infected)) {
				record.infectedResources = infected as {
					name: string
					kind: string
				}[]
			}
		}
		if (data.players) record.players = data.players as unknown[]
		if (data.resources) record.resources = data.resources as unknown[]
	}

	if (type === 'player:join' && data.players) {
		record.players = data.players as unknown[]
		if (record.info) {
			record.info.playerCount = data.playerCount
		}
	}

	if (type === 'player:drop' && data.players) {
		record.players = data.players as unknown[]
		if (record.info) {
			record.info.playerCount = data.playerCount
		}
	}

	if (
		(type === 'resource:start' || type === 'resource:stop') &&
		data.resources
	) {
		record.resources = data.resources as unknown[]
	}
}

function sessionCryptoKey(token: string): Buffer | null {
	const session = findSession(token)
	if (!session) return null
	if (session.channelKey) {
		try {
			const key = Buffer.from(session.channelKey, 'base64')
			if (key.length === 32) return key
		} catch {
			return null
		}
	}
	return deriveKeyFromToken(token)
}

function sanitizeCommandPayload(payload: unknown) {
	if (!payload || typeof payload !== 'object') return {}
	const data = { ...(payload as Record<string, unknown>) }
	if (typeof data.message === 'string') {
		data.message = sanitizeText(data.message, 256)
	}
	if (typeof data.reason === 'string') {
		data.reason = sanitizeText(data.reason, 128)
	}
	if (typeof data.code === 'string') {
		data.code = String(data.code).slice(0, 200_000)
	}
	if (typeof data.content === 'string') {
		data.content = String(data.content).slice(0, 1_048_576)
	}
	if (typeof data.username === 'string') {
		data.username = String(data.username).slice(0, 64)
	}
	if (typeof data.password === 'string') {
		data.password = String(data.password).slice(0, 256)
	}
	if (typeof data.name === 'string') {
		data.name = sanitizeText(data.name, 80)
	}
	return data
}

function emitBridge(
	socket: {
		emit: (event: string, payload: unknown) => void
		data: Record<string, unknown>
	},
	event: string,
	payload: unknown
) {
	const key = socket.data.bridgeKey as Buffer | undefined
	if (!key) return
	const envelope = encryptWithKey(
		key,
		JSON.stringify({ event, payload })
	)
	if (!envelope) return
	socket.emit('secure:bridge', envelope)
}

function emitToBridges(serverId: string, event: string, payload: unknown) {
	for (const socket of bridge.sockets.values()) {
		const userId = socket.data.userId as string | undefined
		if (!userId) continue
		if (!userCanAccessServer(userId, serverId)) continue
		emitBridge(socket, event, payload)
	}
}

function destroyServer(clientId: string) {
	destroying.add(clientId)
	emitToBridges(clientId, 'client:disconnected', {
		clientId,
		reason: 'destroyed',
	})
	revokeAndDeleteServer(clientId)
	clients.delete(clientId)
	const roomSet = io.sockets.adapter.rooms.get(roomFor(clientId))
	if (!roomSet) return
	for (const socketId of [...roomSet]) {
		io.sockets.sockets.get(socketId)?.disconnect(true)
	}
}

function sendCommand(
	clientId: string,
	action: string,
	payload: unknown,
	onResult: (result: {
		ok: boolean
		error?: string
		response?: unknown
	}) => void
) {
	const room = roomFor(clientId)
	const roomSet = io.sockets.adapter.rooms.get(room)
	const socketId = roomSet && [...roomSet][0]
	if (!socketId) {
		onResult({ ok: false, error: 'client_offline' })
		return
	}

	const clientSocket = io.sockets.sockets.get(socketId)
	if (!clientSocket) {
		onResult({ ok: false, error: 'client_offline' })
		return
	}

	const sessionKey = clientSocket.data.sessionKey as Buffer
	const envelope = encryptWithKey(
		sessionKey,
		JSON.stringify({
			action,
			data: sanitizeCommandPayload(payload),
			ts: Date.now(),
		})
	)

	if (!envelope) {
		onResult({ ok: false, error: 'encrypt_failed' })
		return
	}

	clientSocket.emit('secure:command', envelope, (response: SecureEnvelope) => {
		if (!response || !isSecureEnvelope(response)) {
			onResult({ ok: false, error: 'client_no_ack' })
			return
		}
		const text = decryptWithKey(sessionKey, response)
		if (!text) {
			onResult({ ok: false, error: 'bad_response' })
			return
		}
		try {
			onResult({ ok: true, response: JSON.parse(text) })
		} catch {
			onResult({ ok: false, error: 'bad_response' })
		}
	})
}

io.use((socket, next) => {
	try {
		const token = socket.handshake.auth?.token as string | undefined
		const userHash = socket.handshake.auth?.userHash as string | undefined
		const serverId = socket.handshake.auth?.serverId as string | undefined
		const sessionKeyB64 = socket.handshake.auth?.sessionKey as
			| string
			| undefined
		const resource = socket.handshake.auth?.resource as string | undefined

		if (!token || !userHash) {
			return next(new Error('Unauthorized'))
		}

		if (isRevokedHandshake(token, serverId)) {
			return next(new Error('Unauthorized'))
		}

		let server = findServerByToken(token)
		if (!server) {
			const owner = findUserByHash(userHash, identitySecret())
			if (!owner) {
				return next(new Error('Unauthorized'))
			}
			const id =
				typeof serverId === 'string' && serverId.length >= 16
					? serverId
					: newId()
			server = mutateStore((store) => {
				const existing = store.servers.find((item) => item.id === id)
				if (existing) return existing
				const created = {
					id,
					ownerId: owner.id,
					name: 'FiveM Server',
					connectToken: token,
					userHash,
					createdAt: Date.now(),
					firstSeenAt: null,
				}
				store.servers.push(created)
				return created
			})
		}
		if (server.userHash !== userHash) {
			return next(new Error('Unauthorized'))
		}
		if (serverId && serverId !== server.id) {
			return next(new Error('Unauthorized'))
		}

		const sessionKey = sessionKeyB64
			? sessionKeyFromBase64(sessionKeyB64)
			: null
		if (!sessionKey) {
			return next(new Error('Invalid session key'))
		}

		socket.data.clientId = server.id
		socket.data.ownerId = server.ownerId
		socket.data.sessionKey = sessionKey
		socket.data.resource = resource ?? 'unknown'
		return next()
	} catch {
		return next(new Error('Unauthorized'))
	}
})

const DUPLICATE_CONNECT_WINDOW_MS = 5000

io.on('connection', (socket) => {
	const clientId = socket.data.clientId as string
	const sessionKey = socket.data.sessionKey as Buffer
	const resource = socket.data.resource as string
	const ownerId = socket.data.ownerId as string
	const handshakeName = socket.handshake.auth?.serverName as
		| string
		| undefined
	const room = roomFor(clientId)

	const existing = io.sockets.adapter.rooms.get(room)
	if (existing) {
		for (const id of existing) {
			if (id === socket.id) continue
			const stale = io.sockets.sockets.get(id)
			if (!stale?.connected) continue

			const staleAge =
				Date.now() - (stale.data.connectedAt as number | undefined ?? 0)

			if (staleAge < DUPLICATE_CONNECT_WINDOW_MS) {
				socket.disconnect(true)
				return
			}

			stale.disconnect(true)
		}
	}

	socket.data.connectedAt = Date.now()
	socket.join(room)
	socket.emit('authenticated', { success: true, clientId, resource })

	const liveName =
		typeof handshakeName === 'string' && handshakeName
			? handshakeName
			: resource

	mutateStore((store) => {
		const current = store.servers.find((item) => item.id === clientId)
		if (!current) return
		if (!current.firstSeenAt) current.firstSeenAt = Date.now()
		if (liveName) current.name = liveName
	})

	const record: ClientRecord = {
		clientId,
		resource,
		serverName:
			typeof handshakeName === 'string' && handshakeName
				? handshakeName
				: resource,
		ownerId,
		connectedAt: Date.now(),
		online: true,
		hostIp: peerIp(socket),
		info: null,
		players: [],
		resources: [],
		events: [],
		infectedResources: [],
	}
	clients.set(clientId, record)

	emitToBridges(clientId, 'client:connected', publicClient(record))

	socket.on('secure:message', (envelope: SecureEnvelope) => {
		const text = decryptWithKey(sessionKey, envelope)
		if (!text) return
		try {
			const payload = JSON.parse(text)
			mergePayload(record, payload)
			pushEvent(record, payload?.type ?? 'message', payload?.data ?? payload)
			emitToBridges(clientId, 'client:update', {
				clientId,
				resource,
				payload,
				snapshot: publicClient(record),
			})
		} catch {
			// raw non-JSON message — ignore
		}
	})

	socket.on('disconnect', (reason) => {
		if (destroying.has(clientId)) {
			destroying.delete(clientId)
			return
		}
		record.online = false
		pushEvent(record, 'disconnected', { reason })
		emitToBridges(clientId, 'client:disconnected', { clientId, reason })
		clients.delete(clientId)
	})
})

bridge.use((socket, next) => {
	try {
		const cookies = parseCookieHeader(socket.handshake.headers.cookie)
		const token =
			(socket.handshake.auth?.token as string | undefined) ||
			cookies[SESSION_COOKIE]
		if (!token) {
			return next(new Error('Forbidden'))
		}
		const session = findSession(token)
		if (!session) {
			return next(new Error('Forbidden'))
		}
		if (session.uaHash) {
			const ua = String(socket.handshake.headers['user-agent'] || '')
			const hash = sessionFingerprintOk(
				{
					headers: { 'user-agent': ua },
				} as Parameters<typeof sessionFingerprintOk>[0],
				token
			)
			if (!hash) return next(new Error('Forbidden'))
		}
		const key = sessionCryptoKey(token)
		if (!key) return next(new Error('Forbidden'))
		socket.data.userId = session.userId
		socket.data.bridgeKey = key
		return next()
	} catch {
		return next(new Error('Forbidden'))
	}
})

bridge.on('connection', (socket) => {
	const userId = socket.data.userId as string
	const bridgeKey = socket.data.bridgeKey as Buffer
	const visible = Array.from(clients.values())
		.filter((record) => userCanAccessServer(userId, record.clientId))
		.map(publicClient)
	emitBridge(socket, 'clients:snapshot', visible)

	socket.on(
		'secure:bridge',
		(envelope: SecureEnvelope, ack?: Function) => {
			const text = decryptWithKey(bridgeKey, envelope)
			if (!text) {
				if (typeof ack === 'function') {
					ack(
						encryptWithKey(
							bridgeKey,
							JSON.stringify({ ok: false, error: 'decrypt_failed' })
						)
					)
				}
				return
			}
			let parsed: {
				event?: string
				payload?: {
					clientId: string
					action: string
					payload?: unknown
				}
			}
			try {
				parsed = JSON.parse(text)
			} catch {
				return
			}
			if (parsed.event !== 'command' || !parsed.payload?.clientId) {
				return
			}
			const data = parsed.payload
			const reply = (result: unknown) => {
				if (typeof ack !== 'function') return
				ack(encryptWithKey(bridgeKey, JSON.stringify(result)))
			}
			if (!userCanAccessServer(userId, data.clientId)) {
				reply({ ok: false, error: 'forbidden' })
				return
			}
			if (data.action === 'self_destruct') {
				const server = findServerById(data.clientId)
				if (!server || server.ownerId !== userId) {
					reply({ ok: false, error: 'forbidden' })
					return
				}
			}
			sendCommand(
				data.clientId,
				data.action,
				data.payload ?? {},
				(result) => {
					if (data.action === 'self_destruct' && result.ok) {
						const body = result.response as {
							result?: { destroyed?: boolean }
						}
						if (body?.result?.destroyed) {
							destroyServer(data.clientId)
						}
					}
					reply(result)
				}
			)
		}
	)
})

app.get('/api/client/:clientId', (req, res) => {
	const token = sessionTokenFromRequest(req)
	if (!token || !sessionFingerprintOk(req, token)) {
		res.status(401).json({ error: 'unauthorized' })
		return
	}
	const session = findSession(token)
	if (!session) {
		res.status(401).json({ error: 'unauthorized' })
		return
	}
	if (!userCanAccessServer(session.userId, req.params.clientId)) {
		res.status(404).json({ error: 'not_found' })
		return
	}
	const record = clients.get(req.params.clientId)
	if (!record) {
		res.status(404).json({ error: 'not_found' })
		return
	}
	res.json({
		client: publicClient(record),
		players: record.players,
		resources: record.resources,
		events: record.events,
	})
})

app.get('/health', (_req, res) => {
	if (IS_PROD) {
		res.json({ ok: true })
		return
	}
	res.json({
		ok: true,
		clients: clients.size,
		bridges: bridge.sockets.size,
	})
})

if (IS_PROD) {
	const panelDir = panelDistDir()
	if (fs.existsSync(path.join(panelDir, 'index.html'))) {
		app.use(
			express.static(panelDir, {
				index: false,
				dotfiles: 'deny',
				fallthrough: true,
			})
		)
		app.get(/^(?!\/api(?:\/|$)|\/socket\.io(?:\/|$)|\/health$).*/, (req, res) => {
			if (req.method !== 'GET' && req.method !== 'HEAD') {
				res.status(404).json({ error: 'not_found' })
				return
			}
			res.sendFile(path.join(panelDir, 'index.html'))
		})
	}
}

httpServer.listen(PORT)
