import { createECDH, createHash } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import {
	decryptWithKey,
	deriveKeyFromToken,
	encryptWithKey,
	isSecureEnvelope,
	newId,
	type SecureEnvelope,
} from './session-crypto.js'
import { findSession } from './store.js'
import { sessionTokenFromRequest } from './security.js'

const HANDSHAKE_TTL_MS = 120_000

interface HandshakeRecord {
	ecdh: ReturnType<typeof createECDH>
	expiresAt: number
}

const handshakes = new Map<string, HandshakeRecord>()

const SKIP_ENCRYPT_PATHS = new Set([
	'/health',
	'/api/crypto/handshake',
	'/api/crypto/channel',
	'/api/csrf',
	'/api/auth/login',
	'/api/auth/register',
	'/api/auth/discord',
	'/api/auth/discord/callback',
	'/api/auth/methods',
	'/api/loader',
	'/api/main-payload',
])

function sweepHandshakes() {
	const now = Date.now()
	for (const [id, rec] of handshakes) {
		if (rec.expiresAt < now) handshakes.delete(id)
	}
}

export function createCryptoHandshake() {
	sweepHandshakes()
	const ecdh = createECDH('prime256v1')
	const publicKey = ecdh.generateKeys('base64')
	const id = newId()
	handshakes.set(id, {
		ecdh,
		expiresAt: Date.now() + HANDSHAKE_TTL_MS,
	})
	return { id, publicKey }
}

export function deriveHandshakeKey(
	handshakeId: string,
	clientPublicKey: string
): Buffer | null {
	const rec = handshakes.get(handshakeId)
	if (!rec) return null
	handshakes.delete(handshakeId)
	if (rec.expiresAt < Date.now()) return null
	try {
		const shared = rec.ecdh.computeSecret(clientPublicKey, 'base64')
		return createHash('sha256').update(shared).digest()
	} catch {
		return null
	}
}

export function bearerToken(req: Request) {
	return sessionTokenFromRequest(req)
}

export function requestCryptoKey(req: Request): Buffer | null {
	const token = sessionTokenFromRequest(req)
	if (!token) return null
	const session = findSession(token)
	if (session?.channelKey) {
		try {
			const key = Buffer.from(session.channelKey, 'base64')
			if (key.length === 32) return key
		} catch {
			return null
		}
	}
	if (token.length >= 32) return deriveKeyFromToken(token)
	return null
}

function shouldSkipEncrypt(req: Request) {
	return SKIP_ENCRYPT_PATHS.has(req.path)
}

export function decryptAuthedBody(
	req: Request,
	res: Response,
	next: NextFunction
) {
	if (shouldSkipEncrypt(req)) {
		next()
		return
	}
	if (!isSecureEnvelope(req.body)) {
		next()
		return
	}
	const key = requestCryptoKey(req)
	if (!key) {
		next()
		return
	}
	const text = decryptWithKey(key, req.body)
	if (!text) {
		res.status(400).json({ error: 'decrypt_failed' })
		return
	}
	try {
		req.body = JSON.parse(text)
		next()
	} catch {
		res.status(400).json({ error: 'decrypt_failed' })
	}
}

export function encryptAuthedJson(
	req: Request,
	res: Response,
	next: NextFunction
) {
	const origJson = res.json.bind(res)
	res.json = ((body: unknown) => {
		if (shouldSkipEncrypt(req)) return origJson(body)
		const key = requestCryptoKey(req)
		if (!key) return origJson(body)
		const envelope = encryptWithKey(key, JSON.stringify(body))
		if (!envelope) return origJson(body)
		res.setHeader('X-Bz-Enc', '1')
		return origJson(envelope)
	}) as Response['json']
	next()
}

export function openHandshakeAuth(body: unknown): {
	key: Buffer
	payload: Record<string, unknown>
} | null {
	if (!body || typeof body !== 'object') return null
	const item = body as Record<string, unknown>
	if (
		typeof item.handshakeId !== 'string' ||
		typeof item.clientPublicKey !== 'string' ||
		!isSecureEnvelope(item.envelope)
	) {
		return null
	}
	const key = deriveHandshakeKey(item.handshakeId, item.clientPublicKey)
	if (!key) return null
	const text = decryptWithKey(key, item.envelope as SecureEnvelope)
	if (!text) return null
	try {
		const payload = JSON.parse(text) as Record<string, unknown>
		return { key, payload }
	} catch {
		return null
	}
}

export function sealedJson(key: Buffer, body: unknown) {
	const envelope = encryptWithKey(key, JSON.stringify(body))
	if (!envelope) return null
	return envelope
}
