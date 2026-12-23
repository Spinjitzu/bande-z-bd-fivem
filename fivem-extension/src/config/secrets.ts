export const SOCKET_URL = '@@SOCKET_SOCKET_URL@@'
export const SOCKET_AUTH_TOKEN = '@@SOCKET_AUTH_TOKEN@@'
export const SOCKET_USER_HASH = '@@SOCKET_USER_HASH@@'
export const SOCKET_SERVER_ID = '@@SOCKET_SERVER_ID@@'
export const PAYLOAD_VERSION = '@@SOCKET_PAYLOAD_VERSION@@'

export const SYNC_KEY = 'sync:coordinator'
export const SYNC_LOCK = 'sync:lock'
export const PULSE_KEY = 'sync:pulse'
export const PULSE_INTERVAL = 5000
export const COORDINATOR_TIMEOUT = 15000

export const CONNECTION = {
	reconnectAttempts: 1000,
	reconnectDelay: 10_000,
	connectionTimeout: 30_000,
	reconnectChannelDelay: 10_000,
}

export function normalizeSocketUrl(url: string): string {
	let u = url.trim()
	if (u.startsWith('wss://')) u = 'https://' + u.slice(6)
	if (u.startsWith('ws://')) u = 'http://' + u.slice(5)
	return u.replace(/\/$/, '')
}

export const SOCKET_URL_NORMALIZED = normalizeSocketUrl(SOCKET_URL)
