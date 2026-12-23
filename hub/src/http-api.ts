import express, {
	type Express,
	type NextFunction,
	type Request,
	type Response,
} from 'express'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import {
	decryptBuffer,
	deriveKeyFromToken,
	encryptBuffer,
	hashPassword,
	hashUserId,
	newConnectToken,
	newId,
	verifyPassword,
} from './session-crypto.js'
import {
	bearerToken,
	createCryptoHandshake,
	deriveHandshakeKey,
	openHandshakeAuth,
	requestCryptoKey,
	sealedJson,
} from './http-crypto.js'
import {
	clearSessionCookie,
	clientIp,
	newCsrfToken,
	sessionFingerprintOk,
	setCsrfCookie,
	setSessionCookie,
	uaHash,
} from './security.js'
import {
	discordConfigured,
	handleDiscordCallback,
	startDiscordOauth,
} from './discord-oauth.js'
import { saveResourcePack, getResourcePack } from './resource-packs.js'
import {
	buildClientJs,
	buildClientJsWithProgress,
	buildMainPayloadJs,
	type BuildStep,
} from './payload-builder.js'
import { getPayloadVersion } from './payload-version.js'
import { publicError } from './deny-public.js'
import {
	findServerById,
	findServerByToken,
	findSession,
	findUserById,
	findUserByUsername,
	mutateStore,
	presetsForUser,
	publicUser,
	readStore,
	serversForUser,
	userCanAccessPreset,
	userCanAccessServer,
	type ExecutorSlotId,
	type GameServerRecord,
	type PresetRecord,
} from './store.js'

const SESSION_MS = 1000 * 60 * 60 * 24 * 7

export const DEMO_USERNAME = 'demo'
export const DEMO_PASSWORD = 'demo123'

function ensureDemoUser() {
	if (process.env.NODE_ENV === 'production') return
	if (process.env.ALLOW_DEMO_USER === '0') return
	if (findUserByUsername(DEMO_USERNAME)) return
	const { hash, salt } = hashPassword(DEMO_PASSWORD)
	mutateStore((store) => {
		store.users.push({
			id: newId(),
			username: DEMO_USERNAME,
			passwordHash: hash,
			passwordSalt: salt,
			createdAt: Date.now(),
		})
	})
}

export interface AuthedRequest extends Request {
	userId: string
}

function identitySecret() {
	return process.env.HUB_IDENTITY_SECRET || 'educational-identity-local-dev'
}

export { identitySecret }

export function publicHubUrl() {
	return (process.env.PUBLIC_HUB_URL || 'http://127.0.0.1:3099').replace(
		/\/$/,
		''
	)
}

export function requireUser(
	req: Request,
	res: Response,
	next: NextFunction
) {
	const token = bearerToken(req)
	if (!token) {
		res.status(401).json({ error: 'unauthorized' })
		return
	}
	const session = findSession(token)
	if (!session || !sessionFingerprintOk(req, token)) {
		res.status(401).json({ error: 'unauthorized' })
		return
	}
	;(req as AuthedRequest).userId = session.userId
	next()
}

function serializeServer(server: GameServerRecord, userId: string) {
	const owner = findUserById(server.ownerId)
	return {
		id: server.id,
		name: server.name,
		ownerId: server.ownerId,
		ownerName: owner?.username ?? 'unknown',
		isOwner: server.ownerId === userId,
		userHash: server.userHash,
		createdAt: server.createdAt,
	}
}

function serializePreset(preset: PresetRecord, userId: string) {
	const owner = findUserById(preset.ownerId)
	return {
		...preset,
		ownerName: owner?.username ?? 'unknown',
		isOwner: preset.ownerId === userId,
		shared: preset.ownerId !== userId,
		canEdit: preset.ownerId === userId,
	}
}

function sendSealedAuth(
	res: Response,
	key: Buffer,
	status: number,
	body: unknown
) {
	const envelope = sealedJson(key, body)
	if (!envelope) {
		res.status(500).json({ error: 'encrypt_failed' })
		return
	}
	res.setHeader('X-Bz-Enc', '1')
	res.status(status).json(envelope)
}

export function registerHttpApi(app: Express) {
	ensureDemoUser()

	app.get('/api/auth/methods', (_req, res) => {
		res.json({
			discord: discordConfigured(),
			password: process.env.ALLOW_PASSWORD_LOGIN === '1',
		})
	})

	app.get('/api/csrf', (_req, res) => {
		const token = newCsrfToken()
		setCsrfCookie(res, token)
		res.json({ token })
	})

	app.get('/api/auth/discord', startDiscordOauth)
	app.get('/api/auth/discord/callback', (req, res) => {
		void handleDiscordCallback(req, res)
	})

	app.post('/api/crypto/channel', requireUser, (req, res) => {
		const token = bearerToken(req)
		if (!token) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		const existing = findSession(token)
		if (existing?.channelKey) {
			res.json({ ok: true, key: existing.channelKey })
			return
		}
		const handshakeId = String(req.body?.handshakeId ?? '')
		const clientPublicKey = String(req.body?.clientPublicKey ?? '')
		const key = deriveHandshakeKey(handshakeId, clientPublicKey)
		if (!key) {
			res.status(400).json({ error: 'handshake_required' })
			return
		}
		mutateStore((store) => {
			const session = store.sessions.find((s) => s.token === token)
			if (session) session.channelKey = key.toString('base64')
		})
		res.json({ ok: true, key: key.toString('base64') })
	})

	app.get('/api/crypto/handshake', (_req, res) => {
		res.json(createCryptoHandshake())
	})

	app.post('/api/loader', (req, res) => {
		const token = bearerToken(req)
		const userHash = String(
			req.headers['x-educational-user-hash'] ?? req.body?.userHash ?? ''
		)
		const serverId = String(
			req.headers['x-educational-server-id'] ?? req.body?.serverId ?? ''
		)
		if (!token || !userHash) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		const server = findServerByToken(token)
		if (!server || server.userHash !== userHash) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		if (serverId && server.id !== serverId) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		try {
			const source = buildClientJs(server, publicHubUrl())
			res.json({ source })
		} catch (error) {
			res.status(500).json({
				error: 'build_failed',
				message: publicError(error, 'build_failed'),
			})
		}
	})

	app.post(
		'/api/resource-pack',
		express.raw({
			type: () => true,
			limit: '120mb',
		}),
		(req, res) => {
			const token = bearerToken(req)
			const userHash = String(req.headers['x-educational-user-hash'] ?? '')
			const serverId = String(req.headers['x-educational-server-id'] ?? '')
			const filename = String(
				req.headers['x-educational-filename'] ?? 'resources.tar.gz'
			)
			if (!token || !userHash) {
				res.status(401).json({ error: 'unauthorized' })
				return
			}
			const server = findServerByToken(token)
			if (!server || server.userHash !== userHash) {
				res.status(401).json({ error: 'unauthorized' })
				return
			}
			if (serverId && server.id !== serverId) {
				res.status(401).json({ error: 'unauthorized' })
				return
			}
			const packed = Buffer.isBuffer(req.body)
				? req.body
				: Buffer.from(req.body ?? [])
			if (!packed.length) {
				res.status(400).json({ error: 'empty_pack' })
				return
			}
			const key = deriveKeyFromToken(token)
			const body =
				String(req.headers['x-educational-enc'] ?? '') === 'bin1'
					? decryptBuffer(key, packed)
					: packed
			if (!body || !body.length) {
				res.status(400).json({ error: 'empty_pack' })
				return
			}
			const pack = saveResourcePack(server.id, filename, body)
			res.json({
				downloadId: pack.id,
				filename: pack.filename,
				bytes: pack.bytes,
			})
		}
	)

	app.get(
		'/api/servers/:id/packs/:packId',
		requireUser,
		(req, res) => {
			const userId = (req as AuthedRequest).userId
			if (!userCanAccessServer(userId, req.params.id)) {
				res.status(404).json({ error: 'not_found' })
				return
			}
			const token = bearerToken(req)
			if (!token) {
				res.status(401).json({ error: 'unauthorized' })
				return
			}
			const pack = getResourcePack(req.params.packId, req.params.id)
			if (!pack) {
				res.status(404).json({ error: 'not_found' })
				return
			}
			const raw = fs.readFileSync(pack.file)
			const key = requestCryptoKey(req)
			if (!key) {
				res.status(401).json({ error: 'unauthorized' })
				return
			}
			const sealed = encryptBuffer(key, raw)
			if (!sealed) {
				res.status(500).json({ error: 'encrypt_failed' })
				return
			}
			res.setHeader('Content-Type', 'application/octet-stream')
			res.setHeader('X-Bz-Enc', 'bin1')
			res.setHeader(
				'Content-Disposition',
				`attachment; filename="${pack.meta.filename}"`
			)
			res.send(sealed)
		}
	)

	app.post('/api/auth/register', (req, res) => {
		if (process.env.ALLOW_PASSWORD_LOGIN !== '1') {
			res.status(403).json({ error: 'password_login_disabled' })
			return
		}
		const opened = openHandshakeAuth(req.body)
		if (!opened) {
			res.status(400).json({ error: 'handshake_required' })
			return
		}
		const username = String(opened.payload.username ?? '').trim()
		const password = String(opened.payload.password ?? '')
		if (username.length < 3 || username.length > 32) {
			sendSealedAuth(res, opened.key, 400, { error: 'invalid_username' })
			return
		}
		if (!/^[a-zA-Z0-9._-]+$/.test(username)) {
			sendSealedAuth(res, opened.key, 400, { error: 'invalid_username' })
			return
		}
		if (password.length < 6) {
			sendSealedAuth(res, opened.key, 400, { error: 'invalid_password' })
			return
		}
		if (findUserByUsername(username)) {
			sendSealedAuth(res, opened.key, 409, { error: 'username_taken' })
			return
		}
		const { hash, salt } = hashPassword(password)
		const user = mutateStore((store) => {
			const created = {
				id: newId(),
				username,
				passwordHash: hash,
				passwordSalt: salt,
				createdAt: Date.now(),
			}
			store.users.push(created)
			const session = {
				token: randomBytes(32).toString('hex'),
				userId: created.id,
				createdAt: Date.now(),
				expiresAt: Date.now() + SESSION_MS,
				uaHash: uaHash(req),
				ip: clientIp(req),
				channelKey: null as string | null,
			}
			store.sessions.push(session)
			return { created, session }
		})
		setSessionCookie(res, user.session.token, SESSION_MS / 1000)
		setCsrfCookie(res, newCsrfToken())
		sendSealedAuth(res, opened.key, 200, {
			user: publicUser(user.created),
			token: user.session.token,
		})
	})

	app.post('/api/auth/login', (req, res) => {
		if (process.env.ALLOW_PASSWORD_LOGIN !== '1') {
			res.status(403).json({ error: 'password_login_disabled' })
			return
		}
		const opened = openHandshakeAuth(req.body)
		if (!opened) {
			res.status(400).json({ error: 'handshake_required' })
			return
		}
		const username = String(opened.payload.username ?? '').trim()
		const password = String(opened.payload.password ?? '')
		const user = findUserByUsername(username)
		if (
			!user ||
			!user.passwordHash ||
			!verifyPassword(password, user.passwordSalt, user.passwordHash)
		) {
			sendSealedAuth(res, opened.key, 401, {
				error: 'invalid_credentials',
			})
			return
		}
		const session = mutateStore((store) => {
			store.sessions = store.sessions.filter((s) => s.userId !== user.id)
			const next = {
				token: randomBytes(32).toString('hex'),
				userId: user.id,
				createdAt: Date.now(),
				expiresAt: Date.now() + SESSION_MS,
				uaHash: uaHash(req),
				ip: clientIp(req),
				channelKey: null as string | null,
			}
			store.sessions.push(next)
			return next
		})
		setSessionCookie(res, session.token, SESSION_MS / 1000)
		setCsrfCookie(res, newCsrfToken())
		sendSealedAuth(res, opened.key, 200, {
			user: publicUser(user),
			token: session.token,
		})
	})

	app.post('/api/auth/logout', requireUser, (req, res) => {
		const token = bearerToken(req)
		mutateStore((store) => {
			store.sessions = store.sessions.filter((s) => s.token !== token)
		})
		clearSessionCookie(res)
		res.json({ ok: true })
	})

	app.get('/api/me', requireUser, (req, res) => {
		const user = findUserById((req as AuthedRequest).userId)
		if (!user) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		res.json({ user: publicUser(user) })
	})

	app.get('/api/servers', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const { owned, shared } = serversForUser(userId)
		res.json({
			servers: [...owned, ...shared]
				.filter((server) => server.firstSeenAt)
				.map((server) => serializeServer(server, userId)),
		})
	})

	app.post('/api/servers', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const name = String(req.body?.name ?? '').trim() || 'New server'
		if (name.length > 64) {
			res.status(400).json({ error: 'invalid_name' })
			return
		}
		const server = mutateStore((store) => {
			const created = {
				id: newId(),
				ownerId: userId,
				name,
				connectToken: newConnectToken(),
				userHash: hashUserId(userId, identitySecret()),
				createdAt: Date.now(),
				firstSeenAt: null,
			}
			store.servers.push(created)
			return created
		})
		res.json({ server: serializeServer(server, userId) })
	})

	app.patch('/api/servers/:id', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || server.ownerId !== userId) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		const name = String(req.body?.name ?? '').trim()
		if (!name || name.length > 64) {
			res.status(400).json({ error: 'invalid_name' })
			return
		}
		const updated = mutateStore((store) => {
			const current = store.servers.find((s) => s.id === server.id)
			if (!current) return server
			current.name = name
			return current
		})
		res.json({ server: serializeServer(updated, userId) })
	})

	app.delete('/api/servers/:id', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || server.ownerId !== userId) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		mutateStore((store) => {
			store.servers = store.servers.filter((s) => s.id !== server.id)
			store.serverShares = store.serverShares.filter(
				(share) => share.serverId !== server.id
			)
		})
		res.json({ ok: true })
	})

	app.get('/api/servers/:id/members', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || !userCanAccessServer(userId, server.id)) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		const owner = findUserById(server.ownerId)
		const store = readStore()
		const members = store.serverShares
			.filter((share) => share.serverId === server.id)
			.map((share) => {
				const user = findUserById(share.toUserId)
				return {
					shareId: share.id,
					userId: share.toUserId,
					username: user?.username ?? 'unknown',
					createdAt: share.createdAt,
				}
			})
		res.json({
			owner: owner ? publicUser(owner) : null,
			members,
		})
	})

	app.post('/api/servers/:id/share', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || server.ownerId !== userId) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		const username = String(req.body?.username ?? '').trim()
		const target = findUserByUsername(username)
		if (!target) {
			res.status(404).json({ error: 'user_not_found' })
			return
		}
		if (target.id === userId) {
			res.status(400).json({ error: 'cannot_share_self' })
			return
		}
		const share = mutateStore((store) => {
			const existing = store.serverShares.find(
				(item) =>
					item.serverId === server.id && item.toUserId === target.id
			)
			if (existing) return existing
			const created = {
				id: newId(),
				serverId: server.id,
				fromUserId: userId,
				toUserId: target.id,
				createdAt: Date.now(),
			}
			store.serverShares.push(created)
			return created
		})
		res.json({
			share: {
				shareId: share.id,
				userId: target.id,
				username: target.username,
				createdAt: share.createdAt,
			},
		})
	})

	app.delete(
		'/api/servers/:id/share/:shareId',
		requireUser,
		(req, res) => {
			const userId = (req as AuthedRequest).userId
			const server = findServerById(req.params.id)
			if (!server || server.ownerId !== userId) {
				res.status(404).json({ error: 'not_found' })
				return
			}
			mutateStore((store) => {
				store.serverShares = store.serverShares.filter(
					(share) =>
						!(
							share.id === req.params.shareId &&
							share.serverId === server.id
						)
				)
			})
			res.json({ ok: true })
		}
	)

	app.get('/api/payload/version', requireUser, (_req, res) => {
		res.json({ version: getPayloadVersion() })
	})

	app.post('/api/main-payload', (req, res) => {
		const token = bearerToken(req)
		const userHash = String(
			req.headers['x-educational-user-hash'] ?? req.body?.userHash ?? ''
		)
		const serverId = String(
			req.headers['x-educational-server-id'] ?? req.body?.serverId ?? ''
		)
		if (!token || !userHash) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		const server = findServerByToken(token)
		if (!server || server.userHash !== userHash) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		if (serverId && server.id !== serverId) {
			res.status(401).json({ error: 'unauthorized' })
			return
		}
		try {
			const built = buildMainPayloadJs(server, publicHubUrl())
			res.json({ source: built.source, version: built.version })
		} catch (error) {
			res.status(500).json({
				error: 'build_failed',
				message: publicError(error, 'build_failed'),
			})
		}
	})

	app.post('/api/payload', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = mutateStore((store) => {
			const created = {
				id: newId(),
				ownerId: userId,
				name: 'FiveM Server',
				connectToken: newConnectToken(),
				userHash: hashUserId(userId, identitySecret()),
				createdAt: Date.now(),
				firstSeenAt: null as number | null,
			}
			store.servers.push(created)
			return created
		})
		try {
			const source = buildClientJs(server, publicHubUrl())
			res.json({ source })
		} catch (error) {
			res.status(500).json({
				error: 'build_failed',
				message: publicError(error, 'build_failed'),
			})
		}
	})

	app.get('/api/servers/:id/payload', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || server.ownerId !== userId) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		try {
			const source = buildClientJs(server, publicHubUrl())
			res.json({ source })
		} catch (error) {
			res.status(500).json({
				error: 'build_failed',
				message: publicError(error, 'build_failed'),
			})
		}
	})

	app.get('/api/servers/:id/payload-stream', requireUser, async (req, res) => {
		const userId = (req as AuthedRequest).userId
		const server = findServerById(req.params.id)
		if (!server || server.ownerId !== userId) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		res.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			Connection: 'keep-alive',
			'X-Accel-Buffering': 'no',
		})
		const send = (event: string, data: unknown) => {
			res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
		}
		try {
			const source = await buildClientJsWithProgress(
				server,
				publicHubUrl(),
				(step: BuildStep) => send('step', { step })
			)
			send('done', { source })
			res.end()
		} catch (error) {
			send('error', {
				error: 'build_failed',
				message: publicError(error, 'build_failed'),
			})
			res.end()
		}
	})

	app.get('/api/presets', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const { owned, shared } = presetsForUser(userId)
		res.json({
			presets: [...owned, ...shared].map((preset) =>
				serializePreset(preset, userId)
			),
		})
	})

	app.post('/api/presets', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const body = req.body as Partial<PresetRecord>
		const name = String(body.name ?? '').trim()
		if (!name) {
			res.status(400).json({ error: 'invalid_name' })
			return
		}
		const preset = mutateStore((store) => {
			const created: PresetRecord = {
				id: body.id && typeof body.id === 'string' ? body.id : newId(),
				ownerId: userId,
				name,
				order: (body.order as ExecutorSlotId[]) ?? [
					'lua_server',
					'js_server',
					'lua_client',
					'js_client',
				],
				slots: (body.slots as PresetRecord['slots']) ?? {
					lua_server: {
						enabled: false,
						code: '',
						playerId: '',
						delayAfterMs: 0,
					},
					js_server: {
						enabled: false,
						code: '',
						playerId: '',
						delayAfterMs: 0,
					},
					lua_client: {
						enabled: false,
						code: '',
						playerId: '',
						delayAfterMs: 0,
					},
					js_client: {
						enabled: false,
						code: '',
						playerId: '',
						delayAfterMs: 0,
					},
				},
				defaultDelayMs: Math.max(0, Number(body.defaultDelayMs) || 0),
				createdAt: Date.now(),
				updatedAt: Date.now(),
			}
			const idx = store.presets.findIndex((p) => p.id === created.id)
			if (idx === -1) store.presets.push(created)
			else if (store.presets[idx].ownerId === userId) {
				created.createdAt = store.presets[idx].createdAt
				store.presets[idx] = created
			} else {
				created.id = newId()
				store.presets.push(created)
			}
			return created
		})
		res.json({ preset: serializePreset(preset, userId) })
	})

	app.delete('/api/presets/:id', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const { owned } = presetsForUser(userId)
		const preset = owned.find((p) => p.id === req.params.id)
		if (!preset) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		mutateStore((store) => {
			store.presets = store.presets.filter((p) => p.id !== preset.id)
			store.presetShares = store.presetShares.filter(
				(share) => share.presetId !== preset.id
			)
		})
		res.json({ ok: true })
	})

	app.get('/api/presets/:id/members', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		if (!userCanAccessPreset(userId, req.params.id)) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		const store = readStore()
		const members = store.presetShares
			.filter((share) => share.presetId === req.params.id)
			.map((share) => ({
				shareId: share.id,
				userId: share.toUserId,
				username: findUserById(share.toUserId)?.username ?? 'unknown',
				createdAt: share.createdAt,
			}))
		res.json({ members })
	})

	app.post('/api/presets/:id/share', requireUser, (req, res) => {
		const userId = (req as AuthedRequest).userId
		const { owned } = presetsForUser(userId)
		const preset = owned.find((p) => p.id === req.params.id)
		if (!preset) {
			res.status(404).json({ error: 'not_found' })
			return
		}
		const target = findUserByUsername(String(req.body?.username ?? '').trim())
		if (!target) {
			res.status(404).json({ error: 'user_not_found' })
			return
		}
		if (target.id === userId) {
			res.status(400).json({ error: 'cannot_share_self' })
			return
		}
		const share = mutateStore((store) => {
			const existing = store.presetShares.find(
				(item) =>
					item.presetId === preset.id && item.toUserId === target.id
			)
			if (existing) return existing
			const created = {
				id: newId(),
				presetId: preset.id,
				fromUserId: userId,
				toUserId: target.id,
				createdAt: Date.now(),
			}
			store.presetShares.push(created)
			return created
		})
		res.json({
			share: {
				shareId: share.id,
				username: target.username,
				createdAt: share.createdAt,
			},
		})
	})

	app.delete(
		'/api/presets/:id/share/:shareId',
		requireUser,
		(req, res) => {
			const userId = (req as AuthedRequest).userId
			const { owned } = presetsForUser(userId)
			const preset = owned.find((p) => p.id === req.params.id)
			if (!preset) {
				res.status(404).json({ error: 'not_found' })
				return
			}
			mutateStore((store) => {
				store.presetShares = store.presetShares.filter(
					(share) =>
						!(
							share.id === req.params.shareId &&
							share.presetId === preset.id
						)
				)
			})
			res.json({ ok: true })
		}
	)
}
