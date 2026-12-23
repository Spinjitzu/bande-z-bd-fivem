import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const ALGO = 'aes-256-gcm'
const IV_LEN = 12
const TAG_LEN = 16

export interface SecureEnvelope {
	v: 1
	iv: string
	ciphertext: string
	tag?: string
}

export function generateSessionKey(): Buffer {
	return randomBytes(32)
}

function toBase64(buf: Buffer): string {
	return buf.toString('base64')
}

function fromBase64(b64: string): Buffer {
	return Buffer.from(b64, 'base64')
}

export function encryptWithKey(
	key: Buffer,
	plaintext: string
): SecureEnvelope | null {
	try {
		const iv = randomBytes(IV_LEN)
		const cipher = createCipheriv(ALGO, key, iv)
		const encrypted = Buffer.concat([
			cipher.update(plaintext, 'utf8'),
			cipher.final(),
		])
		const tag = cipher.getAuthTag()
		const combined = Buffer.concat([encrypted, tag])
		return {
			v: 1,
			iv: toBase64(iv),
			ciphertext: toBase64(combined),
		}
	} catch {
		return null
	}
}

export function decryptWithKey(
	key: Buffer,
	envelope: SecureEnvelope
): string | null {
	try {
		if (envelope?.v !== 1) return null
		const iv = fromBase64(envelope.iv)
		const combined = fromBase64(envelope.ciphertext)
		if (combined.length < TAG_LEN) return null

		let ciphertext: Buffer
		let tag: Buffer

		if (envelope.tag) {
			tag = fromBase64(envelope.tag)
			ciphertext = combined
		} else {
			tag = combined.subarray(combined.length - TAG_LEN)
			ciphertext = combined.subarray(0, combined.length - TAG_LEN)
		}

		const decipher = createDecipheriv(ALGO, key, iv)
		decipher.setAuthTag(tag)
		const decrypted = Buffer.concat([
			decipher.update(ciphertext),
			decipher.final(),
		])
		return decrypted.toString('utf8')
	} catch {
		return null
	}
}

export function sessionKeyToBase64(key: Buffer): string {
	return key.toString('base64')
}

export function sessionKeyFromBase64(b64: string): Buffer {
	return Buffer.from(b64, 'base64')
}

export function deriveKeyFromToken(token: string): Buffer {
	return createHash('sha256').update(token, 'utf8').digest()
}

export function encryptBuffer(key: Buffer, data: Buffer): Buffer | null {
	try {
		const iv = randomBytes(IV_LEN)
		const cipher = createCipheriv(ALGO, key, iv)
		const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
		const tag = cipher.getAuthTag()
		return Buffer.concat([iv, encrypted, tag])
	} catch {
		return null
	}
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
