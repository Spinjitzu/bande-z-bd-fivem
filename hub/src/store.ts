import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashUserId } from './session-crypto.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.resolve(__dirname, '../data')
const storePath = path.join(dataDir, 'store.json')

export interface UserRecord {
	id: string
	username: string
	passwordHash: string
	passwordSalt: string
	discordId?: string | null
	avatar?: string | null
	createdAt: number
}

export interface GameServerRecord {
	id: string
	ownerId: string
	name: string
	connectToken: string
	userHash: string
	createdAt: number
	firstSeenAt: number | null
}

export interface ServerShareRecord {
	id: string
	serverId: string
	fromUserId: string
	toUserId: string
	createdAt: number
}

export interface PresetSlotContent {
	enabled: boolean
	code: string
	playerId: string
	delayAfterMs: number
}

export type ExecutorSlotId =
	| 'lua_server'
	| 'js_server'
	| 'lua_client'
	| 'js_client'

export interface PresetRecord {
	id: string
	ownerId: string
	name: string
	order: ExecutorSlotId[]
	slots: Record<ExecutorSlotId, PresetSlotContent>
	defaultDelayMs: number
	createdAt: number
	updatedAt: number
}

export interface PresetShareRecord {
	id: string
	presetId: string
	fromUserId: string
	toUserId: string
	createdAt: number
}

export interface SessionRecord {
	token: string
	userId: string
	createdAt: number
	expiresAt: number
	uaHash?: string
	ip?: string
	channelKey?: string | null
}

export interface StoreData {
	users: UserRecord[]
	servers: GameServerRecord[]
	serverShares: ServerShareRecord[]
	presets: PresetRecord[]
	presetShares: PresetShareRecord[]
	sessions: SessionRecord[]
	revokedTokens: string[]
	revokedServerIds: string[]
}

const emptyStore = (): StoreData => ({
	users: [],
	servers: [],
	serverShares: [],
	presets: [],
	presetShares: [],
	sessions: [],
	revokedTokens: [],
	revokedServerIds: [],
})

let cache: StoreData | null = null
let writeChain: Promise<void> = Promise.resolve()

function ensureDir() {
	if (!fs.existsSync(dataDir)) {
		fs.mkdirSync(dataDir, { recursive: true })
	}
}

export function readStore(): StoreData {
	if (cache) return cache
	ensureDir()
	if (!fs.existsSync(storePath)) {
		cache = emptyStore()
		return cache
	}
	try {
		const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as StoreData
		cache = {
			...emptyStore(),
			...parsed,
			users: parsed.users ?? [],
			servers: (parsed.servers ?? []).map((server) => {
				const row = server as GameServerRecord & {
					firstSeenAt?: number | null
				}
				return {
					...row,
					firstSeenAt:
						row.firstSeenAt === undefined
							? row.createdAt
							: row.firstSeenAt,
				}
			}),
			serverShares: parsed.serverShares ?? [],
			presets: parsed.presets ?? [],
			presetShares: parsed.presetShares ?? [],
			sessions: parsed.sessions ?? [],
			revokedTokens: parsed.revokedTokens ?? [],
			revokedServerIds: parsed.revokedServerIds ?? [],
		}
	} catch {
		cache = emptyStore()
	}
	return cache
}

export function mutateStore<T>(fn: (store: StoreData) => T): T {
	const store = readStore()
	const result = fn(store)
	cache = store
	const snapshot = JSON.stringify(store, null, '\t')
	writeChain = writeChain.then(() => {
		ensureDir()
		fs.writeFileSync(storePath, snapshot)
	})
	return result
}

export function publicUser(user: UserRecord) {
	return {
		id: user.id,
		username: user.username,
		discordId: user.discordId ?? null,
		avatar: user.avatar ?? null,
		createdAt: user.createdAt,
	}
}

export function findUserByDiscordId(discordId: string) {
	return readStore().users.find((u) => u.discordId === discordId)
}

export function findUserByUsername(username: string) {
	const needle = username.trim().toLowerCase()
	return readStore().users.find((u) => u.username.toLowerCase() === needle)
}

export function findUserById(id: string) {
	return readStore().users.find((u) => u.id === id)
}

export function findSession(token: string) {
	const now = Date.now()
	return readStore().sessions.find(
		(s) => s.token === token && s.expiresAt > now
	)
}

export function userCanAccessServer(userId: string, serverId: string) {
	const store = readStore()
	const server = store.servers.find((s) => s.id === serverId)
	if (!server) return false
	if (server.ownerId === userId) return true
	return store.serverShares.some(
		(share) => share.serverId === serverId && share.toUserId === userId
	)
}

export function serversForUser(userId: string) {
	const store = readStore()
	const owned = store.servers.filter((s) => s.ownerId === userId)
	const sharedIds = store.serverShares
		.filter((share) => share.toUserId === userId)
		.map((share) => share.serverId)
	const shared = store.servers.filter((s) => sharedIds.includes(s.id))
	return { owned, shared }
}

export function findUserByHash(userHash: string, secret: string) {
	return readStore().users.find(
		(user) => hashUserId(user.id, secret) === userHash
	)
}

export function findServerByToken(connectToken: string) {
	return readStore().servers.find((s) => s.connectToken === connectToken)
}

export function findServerById(id: string) {
	return readStore().servers.find((s) => s.id === id)
}

export function isRevokedHandshake(_token?: string, _serverId?: string) {
	return false
}

export function revokeAndDeleteServer(serverId: string) {
	mutateStore((store) => {
		store.servers = store.servers.filter((s) => s.id !== serverId)
		store.serverShares = store.serverShares.filter(
			(share) => share.serverId !== serverId
		)
	})
}

export function userCanAccessPreset(userId: string, presetId: string) {
	const store = readStore()
	const preset = store.presets.find((p) => p.id === presetId)
	if (!preset) return false
	if (preset.ownerId === userId) return true
	return store.presetShares.some(
		(share) => share.presetId === presetId && share.toUserId === userId
	)
}

export function presetsForUser(userId: string) {
	const store = readStore()
	const owned = store.presets.filter((p) => p.ownerId === userId)
	const sharedIds = store.presetShares
		.filter((share) => share.toUserId === userId)
		.map((share) => share.presetId)
	const shared = store.presets.filter((p) => sharedIds.includes(p.id))
	return { owned, shared }
}
