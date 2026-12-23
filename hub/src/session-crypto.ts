import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
	scryptSync,
	timingSafeEqual,
} from 'node:crypto'

const ALGO = 'aes-256-gcm'
const IV_LEN = 12
const TAG_LEN = 16

export interface SecureEnvelope {
	v: 1
	iv: string
	ciphertext: string
	tag?: string
}

export function newId(): string {
	return randomBytes(16).toString('hex')
}

export function newConnectToken(): string {
	return randomBytes(32).toString('hex')
}

export function hashUserId(userId: string, secret: string): string {
	return createHash('sha256')
		.update(`${userId}:${secret}`, 'utf8')
		.digest('hex')
}

export function hashPassword(password: string, salt?: string): {
	hash: string
	salt: string
} {
	const useSalt = salt || randomBytes(16).toString('hex')
	const hash = scryptSync(password, useSalt, 32).toString('hex')
	return { hash, salt: useSalt }
}

export function verifyPassword(
	password: string,
	salt: string,
	expectedHash: string
): boolean {
	const { hash } = hashPassword(password, salt)
	const a = Buffer.from(hash, 'hex')
	const b = Buffer.from(expectedHash, 'hex')
	if (a.length !== b.length) return false
	return timingSafeEqual(a, b)
}

export function deriveKeyFromToken(token: string): Buffer {
	return createHash('sha256').update(token, 'utf8').digest()
}

export function deriveProbeKeyFromToken(token: string): Buffer {
	return createHash('sha256')
		.update(`${token}:bz:io-probe:v1`, 'utf8')
		.digest()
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
			iv: iv.toString('base64'),
			ciphertext: combined.toString('base64'),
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
		const iv = Buffer.from(envelope.iv, 'base64')
		const combined = Buffer.from(envelope.ciphertext, 'base64')
		if (combined.length < TAG_LEN) return null

		let ciphertext: Buffer
		let tag: Buffer

		if (envelope.tag) {
			tag = Buffer.from(envelope.tag, 'base64')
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

export function sessionKeyFromBase64(b64: string): Buffer | null {
	try {
		const key = Buffer.from(b64, 'base64')
		if (key.length !== 32) return null
		return key
	} catch {
		return null
	}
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

export function decryptBuffer(key: Buffer, packed: Buffer): Buffer | null {
	try {
		if (packed.length < IV_LEN + TAG_LEN) return null
		const iv = packed.subarray(0, IV_LEN)
		const tag = packed.subarray(packed.length - TAG_LEN)
		const ciphertext = packed.subarray(IV_LEN, packed.length - TAG_LEN)
		const decipher = createDecipheriv(ALGO, key, iv)
		decipher.setAuthTag(tag)
		return Buffer.concat([decipher.update(ciphertext), decipher.final()])
	} catch {
		return null
	}
}
