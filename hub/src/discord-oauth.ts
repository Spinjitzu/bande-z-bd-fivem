import { randomBytes } from 'node:crypto'
import type { Request, Response } from 'express'
import { newId } from './session-crypto.js'
import { clientIp, panelOrigin, uaHash } from './security.js'
import { mutateStore, type UserRecord } from './store.js'

interface OauthState {
	expiresAt: number
}

const oauthStates = new Map<string, OauthState>()
const SESSION_MS = 1000 * 60 * 60 * 24 * 7

function sweepStates() {
	const now = Date.now()
	for (const [id, rec] of oauthStates) {
		if (rec.expiresAt < now) oauthStates.delete(id)
	}
}

export function discordConfigured() {
	return Boolean(
		process.env.DISCORD_CLIENT_ID &&
			process.env.DISCORD_CLIENT_SECRET &&
			process.env.DISCORD_GUILD_ID &&
			process.env.DISCORD_REQUIRED_ROLE_ID
	)
}

function redirectUri() {
	return (
		process.env.DISCORD_REDIRECT_URI ||
		`${panelOrigin()}/api/auth/discord/callback`
	)
}

export function startDiscordOauth(_req: Request, res: Response) {
	if (!discordConfigured()) {
		res.status(503).json({ error: 'discord_not_configured' })
		return
	}
	sweepStates()
	const state = randomBytes(16).toString('hex')
	oauthStates.set(state, { expiresAt: Date.now() + 10 * 60 * 1000 })
	const url = new URL('https://discord.com/api/oauth2/authorize')
	url.searchParams.set('client_id', process.env.DISCORD_CLIENT_ID || '')
	url.searchParams.set('redirect_uri', redirectUri())
	url.searchParams.set('response_type', 'code')
	url.searchParams.set('scope', 'identify guilds.members.read')
	url.searchParams.set('prompt', 'consent')
	url.searchParams.set('state', state)
	res.redirect(url.toString())
}

async function exchangeCode(code: string) {
	const body = new URLSearchParams({
		client_id: process.env.DISCORD_CLIENT_ID || '',
		client_secret: process.env.DISCORD_CLIENT_SECRET || '',
		grant_type: 'authorization_code',
		code,
		redirect_uri: redirectUri(),
	})
	const res = await fetch('https://discord.com/api/oauth2/token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body,
	})
	if (!res.ok) return null
	return (await res.json()) as { access_token?: string }
}

async function fetchDiscordUser(accessToken: string) {
	const res = await fetch('https://discord.com/api/users/@me', {
		headers: { Authorization: `Bearer ${accessToken}` },
	})
	if (!res.ok) return null
	return (await res.json()) as {
		id?: string
		username?: string
		global_name?: string
		avatar?: string
	}
}

async function memberHasRequiredRole(accessToken: string) {
	const guildId = process.env.DISCORD_GUILD_ID || ''
	const roleId = process.env.DISCORD_REQUIRED_ROLE_ID || ''
	const res = await fetch(
		`https://discord.com/api/v10/users/@me/guilds/${guildId}/member`,
		{ headers: { Authorization: `Bearer ${accessToken}` } }
	)
	if (res.status === 404) return 'no_guild' as const
	if (!res.ok) return 'discord_error' as const
	const member = (await res.json()) as { roles?: string[] }
	const roles = member.roles ?? []
	if (!roles.includes(roleId)) return 'no_role' as const
	return 'ok' as const
}

function upsertDiscordUser(profile: {
	id: string
	username: string
	avatar: string | null
}): UserRecord {
	return mutateStore((store) => {
		const existing = store.users.find((u) => u.discordId === profile.id)
		if (existing) {
			existing.username = profile.username
			existing.avatar = profile.avatar
			return existing
		}
		const created: UserRecord = {
			id: newId(),
			username: profile.username,
			discordId: profile.id,
			avatar: profile.avatar,
			passwordHash: '',
			passwordSalt: '',
			createdAt: Date.now(),
		}
		store.users.push(created)
		return created
	})
}

export async function handleDiscordCallback(req: Request, res: Response) {
	const panel = panelOrigin()
	const fail = (code: string) => {
		res.redirect(`${panel}/?error=${encodeURIComponent(code)}`)
	}
	if (!discordConfigured()) {
		fail('discord_not_configured')
		return
	}
	const error = String(req.query.error || '')
	if (error) {
		fail('oauth_denied')
		return
	}
	const code = String(req.query.code || '')
	const state = String(req.query.state || '')
	const pending = oauthStates.get(state)
	oauthStates.delete(state)
	if (!code || !pending || pending.expiresAt < Date.now()) {
		fail('bad_state')
		return
	}
	try {
		const token = await exchangeCode(code)
		if (!token?.access_token) {
			fail('oauth_failed')
			return
		}
		const profile = await fetchDiscordUser(token.access_token)
		if (!profile?.id) {
			fail('oauth_failed')
			return
		}
		const gate = await memberHasRequiredRole(token.access_token)
		if (gate !== 'ok') {
			fail(gate)
			return
		}
		const username =
			(profile.global_name || profile.username || 'user')
				.replace(/[^\w.\- ]+/g, '')
				.slice(0, 32) || 'user'
		const avatar = profile.avatar
			? `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png`
			: null
		const user = upsertDiscordUser({
			id: profile.id,
			username,
			avatar,
		})
		const session = mutateStore((store) => {
			store.sessions = store.sessions.filter(
				(item) => item.userId !== user.id
			)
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
		const { setSessionCookie, setCsrfCookie, newCsrfToken } =
			await import('./security.js')
		setSessionCookie(res, session.token, SESSION_MS / 1000)
		setCsrfCookie(res, newCsrfToken())
		res.redirect(`${panel}/`)
	} catch {
		fail('oauth_failed')
	}
}
