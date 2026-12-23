import { createHash, randomBytes } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { findSession } from './store.js'

export const SESSION_COOKIE = 'bz_sid'
export const CSRF_COOKIE = 'bz_csrf'
export const CSRF_HEADER = 'x-educational-csrf'

const CSRF_SKIP = new Set([
	'/health',
	'/api/crypto/handshake',
	'/api/crypto/channel',
	'/api/auth/discord',
	'/api/auth/discord/callback',
	'/api/auth/methods',
	'/api/auth/login',
	'/api/auth/register',
	'/api/loader',
	'/api/main-payload',
	'/api/resource-pack',
])

const ORIGIN_SKIP = new Set([
	'/health',
	'/api/loader',
	'/api/main-payload',
	'/api/resource-pack',
	'/api/auth/discord/callback',
])

interface RateBucket {
	count: number
	resetAt: number
}

const rateBuckets = new Map<string, RateBucket>()

export function panelOrigin() {
	return (process.env.PANEL_ORIGIN || 'http://127.0.0.1:3100').replace(
		/\/$/,
		''
	)
}

export function cookieSecure() {
	return process.env.COOKIE_SECURE === '1' || process.env.COOKIE_SECURE === 'true'
}

export function parseCookies(req: Request) {
	const header = req.headers.cookie || ''
	const out: Record<string, string> = {}
	for (const part of header.split(';')) {
		const trimmed = part.trim()
		if (!trimmed) continue
		const eq = trimmed.indexOf('=')
		if (eq <= 0) continue
		const key = trimmed.slice(0, eq).trim()
		const value = trimmed.slice(eq + 1)
		try {
			out[key] = decodeURIComponent(value)
		} catch {
			out[key] = value
		}
	}
	return out
}

export function parseCookieHeader(header: string | undefined) {
	const fake = { headers: { cookie: header || '' } } as Request
	return parseCookies(fake)
}

export function clientIp(req: Request) {
	const forwarded = req.headers['x-forwarded-for']
	if (typeof forwarded === 'string' && forwarded.trim()) {
		return forwarded.split(',')[0].trim().slice(0, 64)
	}
	return (req.socket.remoteAddress || '').slice(0, 64)
}

export function uaHash(req: Request) {
	const ua = String(req.headers['user-agent'] || '').slice(0, 256)
	return createHash('sha256').update(ua, 'utf8').digest('hex').slice(0, 32)
}

export function sessionTokenFromRequest(req: Request) {
	const header = req.headers.authorization
	if (header?.startsWith('Bearer ')) return header.slice(7).trim()
	const cookies = parseCookies(req)
	return cookies[SESSION_COOKIE] || null
}

function cookiePair(
	name: string,
	value: string,
	opts: { httpOnly: boolean; maxAge: number }
) {
	const parts = [
		`${name}=${encodeURIComponent(value)}`,
		'Path=/',
		`Max-Age=${opts.maxAge}`,
		'SameSite=Lax',
	]
	if (opts.httpOnly) parts.push('HttpOnly')
	if (cookieSecure()) parts.push('Secure')
	return parts.join('; ')
}

export function setSessionCookie(res: Response, token: string, maxAgeSec: number) {
	res.append('Set-Cookie', cookiePair(SESSION_COOKIE, token, {
		httpOnly: true,
		maxAge: maxAgeSec,
	}))
}

export function clearSessionCookie(res: Response) {
	res.append('Set-Cookie', cookiePair(SESSION_COOKIE, '', {
		httpOnly: true,
		maxAge: 0,
	}))
}

export function setCsrfCookie(res: Response, token: string) {
	res.append('Set-Cookie', cookiePair(CSRF_COOKIE, token, {
		httpOnly: false,
		maxAge: 60 * 60 * 24 * 7,
	}))
}

export function newCsrfToken() {
	return randomBytes(24).toString('hex')
}

export function securityHeaders(
	_req: Request,
	res: Response,
	next: NextFunction
) {
	res.setHeader('X-Content-Type-Options', 'nosniff')
	res.setHeader('X-Frame-Options', 'DENY')
	res.setHeader('Referrer-Policy', 'no-referrer')
	res.setHeader('X-DNS-Prefetch-Control', 'off')
	res.setHeader(
		'Permissions-Policy',
		'camera=(), microphone=(), geolocation=()'
	)
	if (
		_req.path.startsWith('/api') ||
		_req.path === '/health'
	) {
		res.setHeader(
			'Content-Security-Policy',
			"default-src 'none'; frame-ancestors 'none'"
		)
	} else {
		res.setHeader(
			'Content-Security-Policy',
			"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://cdn.discordapp.com; font-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
		)
	}
	res.removeHeader('X-Powered-By')
	next()
}

export function originGuard(req: Request, res: Response, next: NextFunction) {
	if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
		next()
		return
	}
	if (ORIGIN_SKIP.has(req.path)) {
		next()
		return
	}
	const allowed = panelOrigin()
	const origin = String(req.headers.origin || '')
	const referer = String(req.headers.referer || '')
	if (origin && origin !== allowed) {
		res.status(403).json({ error: 'bad_origin' })
		return
	}
	if (!origin && referer && !referer.startsWith(allowed)) {
		res.status(403).json({ error: 'bad_origin' })
		return
	}
	next()
}

export function csrfGuard(req: Request, res: Response, next: NextFunction) {
	if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
		next()
		return
	}
	if (CSRF_SKIP.has(req.path)) {
		next()
		return
	}
	const cookies = parseCookies(req)
	const cookie = cookies[CSRF_COOKIE] || ''
	const header = String(req.headers[CSRF_HEADER] || '')
	if (!cookie || !header || cookie.length < 16 || cookie !== header) {
		res.status(403).json({ error: 'csrf' })
		return
	}
	next()
}

export function rateLimit(opts: {
	windowMs: number
	max: number
	prefix: string
}) {
	return (req: Request, res: Response, next: NextFunction) => {
		if (
			req.path === '/api/loader' ||
			req.path === '/api/resource-pack'
		) {
			next()
			return
		}
		const key = `${opts.prefix}:${clientIp(req)}`
		const now = Date.now()
		let bucket = rateBuckets.get(key)
		if (!bucket || bucket.resetAt < now) {
			bucket = { count: 0, resetAt: now + opts.windowMs }
			rateBuckets.set(key, bucket)
		}
		bucket.count += 1
		if (bucket.count > opts.max) {
			res.status(429).json({ error: 'rate_limited' })
			return
		}
		next()
	}
}

export function sessionFingerprintOk(req: Request, token: string) {
	const session = findSession(token)
	if (!session) return false
	if (session.uaHash && session.uaHash !== uaHash(req)) return false
	return true
}

export function sanitizeText(value: unknown, max: number) {
	const text = String(value ?? '')
		.replace(/[<>]/g, '')
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
		.slice(0, max)
	return text.trim()
}
