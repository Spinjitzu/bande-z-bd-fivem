import { createHandshakeBox, encryptWithKey } from './secure-codec'

let channelKey: Uint8Array | null = null
let csrfToken = ''

export function getChannelKey() {
	return channelKey
}

export function getCsrfToken() {
	return csrfToken
}

export function clearChannel() {
	channelKey = null
}

export async function refreshChannel() {
	clearChannel()
	return establishChannel()
}

export async function loadCsrf() {
	const res = await fetch('/api/csrf', { credentials: 'include' })
	if (!res.ok) throw new Error('csrf_failed')
	const data = (await res.json()) as { token?: string }
	if (!data.token) throw new Error('csrf_failed')
	csrfToken = data.token
	return csrfToken
}

export async function ensureChannel() {
	if (channelKey) return channelKey
	return establishChannel()
}

export async function establishChannel() {
	await loadCsrf()
	const box = await createHandshakeBox('{}')
	const res = await fetch('/api/crypto/channel', {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			handshakeId: box.body.handshakeId,
			clientPublicKey: box.body.clientPublicKey,
		}),
	})
	if (res.status === 401) throw new Error('unauthorized')
	if (!res.ok) throw new Error('channel_failed')
	const data = (await res.json()) as { ok?: boolean; key?: string }
	if (data.key) {
		const binary = atob(data.key)
		const bytes = new Uint8Array(binary.length)
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
		channelKey = bytes
	} else {
		channelKey = box.keyBytes
	}
	return channelKey
}

export async function encryptBody(plaintext: string) {
	if (!channelKey) throw new Error('no_channel')
	return encryptWithKey(channelKey, plaintext)
}
