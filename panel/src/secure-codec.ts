import { HUB_URL } from './config'

export interface SecureEnvelope {
	v: 1
	iv: string
	ciphertext: string
	tag?: string
}

function bytesToB64(bytes: Uint8Array) {
	let binary = ''
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i])
	}
	return btoa(binary)
}

function b64ToBytes(b64: string) {
	const binary = atob(b64)
	const out = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i)
	}
	return out
}

export function isSecureEnvelope(value: unknown): value is SecureEnvelope {
	if (!value || typeof value !== 'object') return false
	const item = value as Record<string, unknown>
	return (
		item.v === 1 &&
		typeof item.iv === 'string' &&
		typeof item.ciphertext === 'string'
	)
}

export async function deriveKeyFromToken(token: string) {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(token)
	)
	return new Uint8Array(digest)
}

async function importAesKey(raw: Uint8Array, usage: KeyUsage[]) {
	return crypto.subtle.importKey(
		'raw',
		raw as BufferSource,
		'AES-GCM',
		false,
		usage
	)
}

export async function encryptWithKey(
	keyBytes: Uint8Array,
	plaintext: string
): Promise<SecureEnvelope> {
	const iv = crypto.getRandomValues(new Uint8Array(12))
	const key = await importAesKey(keyBytes, ['encrypt'])
	const encrypted = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv },
			key,
			new TextEncoder().encode(plaintext)
		)
	)
	return {
		v: 1,
		iv: bytesToB64(iv),
		ciphertext: bytesToB64(encrypted),
	}
}

export async function decryptWithKey(
	keyBytes: Uint8Array,
	envelope: SecureEnvelope
): Promise<string | null> {
	try {
		if (envelope.v !== 1) return null
		const iv = b64ToBytes(envelope.iv)
		let combined = b64ToBytes(envelope.ciphertext)
		if (envelope.tag) {
			const tag = b64ToBytes(envelope.tag)
			const next = new Uint8Array(combined.length + tag.length)
			next.set(combined)
			next.set(tag, combined.length)
			combined = next
		}
		const key = await importAesKey(keyBytes, ['decrypt'])
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: iv as BufferSource },
			key,
			combined as BufferSource
		)
		return new TextDecoder().decode(plain)
	} catch {
		return null
	}
}

export async function decryptBuffer(
	keyBytes: Uint8Array,
	packed: ArrayBuffer
) {
	const bytes = new Uint8Array(packed)
	if (bytes.length < 28) return null
	const iv = bytes.subarray(0, 12)
	const rest = bytes.subarray(12)
	try {
		const key = await importAesKey(keyBytes, ['decrypt'])
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: iv as BufferSource },
			key,
			rest as BufferSource
		)
		return new Uint8Array(plain)
	} catch {
		return null
	}
}

export async function createHandshakeBox(plaintext: string) {
	const handshake = await fetchHandshake()
	const pair = await crypto.subtle.generateKey(
		{ name: 'ECDH', namedCurve: 'P-256' },
		true,
		['deriveBits']
	)
	const clientRaw = new Uint8Array(
		await crypto.subtle.exportKey('raw', pair.publicKey)
	)
	const serverRaw = b64ToBytes(handshake.publicKey)
	const serverPub = await crypto.subtle.importKey(
		'raw',
		serverRaw as BufferSource,
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		[]
	)
	const shared = new Uint8Array(
		await crypto.subtle.deriveBits(
			{ name: 'ECDH', public: serverPub },
			pair.privateKey,
			256
		)
	)
	const keyBytes = new Uint8Array(
		await crypto.subtle.digest('SHA-256', shared as BufferSource)
	)
	const envelope = await encryptWithKey(keyBytes, plaintext)
	return {
		keyBytes,
		body: {
			handshakeId: handshake.id,
			clientPublicKey: bytesToB64(clientRaw),
			envelope,
		},
	}
}

async function fetchHandshake() {
	const res = await fetch(`${HUB_URL}/api/crypto/handshake`)
	if (!res.ok) throw new Error('handshake_failed')
	const data = (await res.json()) as { id?: string; publicKey?: string }
	if (!data.id || !data.publicKey) throw new Error('handshake_failed')
	return { id: data.id, publicKey: data.publicKey }
}
