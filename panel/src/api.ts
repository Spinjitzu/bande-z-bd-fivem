import { HUB_URL } from './config'
import {
	createHandshakeBox,
	decryptBuffer,
	decryptWithKey,
	encryptWithKey,
	isSecureEnvelope,
} from './secure-codec'
import {
	clearChannel,
	getChannelKey,
	getCsrfToken,
	refreshChannel,
} from './session-channel'

export { HUB_URL }

export function getSessionToken() {
	return null
}

export function setSessionToken(_token: string | null) {
	if (!_token) clearChannel()
}

export interface AuthUser {
	id: string
	username: string
	discordId?: string | null
	avatar?: string | null
	createdAt: number
}

async function unwrapResponse(res: Response, handshakeKey?: Uint8Array) {
	const contentType = res.headers.get('content-type') || ''
	const keyBytes = handshakeKey || getChannelKey()
	if (res.headers.get('x-educational-enc') === 'bin1') {
		if (!keyBytes) throw new Error('unauthorized')
		const packed = await res.arrayBuffer()
		const plain = await decryptBuffer(keyBytes, packed)
		if (!plain) throw new Error('decrypt_failed')
		return plain
	}
	if (
		!contentType.includes('application/json') &&
		!contentType.includes('json')
	) {
		if (!res.ok) throw new Error(`http_${res.status}`)
		return (await res.arrayBuffer()) as unknown
	}
	const data = await res.json()
	if (isSecureEnvelope(data) && keyBytes) {
		const text = await decryptWithKey(keyBytes, data)
		if (!text) throw new Error('decrypt_failed')
		return JSON.parse(text)
	}
	return data
}

export async function api<T>(
	path: string,
	options: RequestInit = {},
	retry = true
): Promise<T> {
	const headers = new Headers(options.headers)
	const csrf = getCsrfToken()
	if (csrf) headers.set('X-Bz-Csrf', csrf)

	let body = options.body
	const key = getChannelKey()
	if (key && body && typeof body === 'string') {
		const envelope = await encryptWithKey(key, body)
		headers.set('Content-Type', 'application/json')
		body = JSON.stringify(envelope)
	} else if (
		body &&
		typeof body === 'string' &&
		!headers.has('Content-Type')
	) {
		headers.set('Content-Type', 'application/json')
	}

	const res = await fetch(`${HUB_URL}${path}`, {
		...options,
		headers,
		body,
		credentials: 'include',
	})

	let data: { error?: string; message?: string } & T
	try {
		data = (await unwrapResponse(res)) as {
			error?: string
			message?: string
		} & T
	} catch (err) {
		const code =
			err instanceof Error ? err.message : 'request_failed'
		if (
			retry &&
			(code === 'decrypt_failed' || code === 'unauthorized')
		) {
			await refreshChannel()
			return api<T>(path, options, false)
		}
		throw err
	}

	if (res.status === 401) {
		const errCode = (data as { error?: string }).error || 'unauthorized'
		if (errCode === 'unauthorized') clearChannel()
		throw new Error(errCode)
	}
	if (!res.ok) {
		throw new Error(
			(data as { message?: string; error?: string }).message ||
				(data as { error?: string }).error ||
				`http_${res.status}`
		)
	}
	return data as T
}

export async function authRequest<T>(
	path: '/api/auth/login' | '/api/auth/register',
	username: string,
	password: string
): Promise<T> {
	const box = await createHandshakeBox(JSON.stringify({ username, password }))
	const res = await fetch(`${HUB_URL}${path}`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(box.body),
	})
	const data = (await unwrapResponse(res, box.keyBytes)) as {
		error?: string
		token?: string
	} & T
	if (!res.ok) {
		throw new Error(data.error || `http_${res.status}`)
	}
	return data as T
}

export async function downloadResourcePack(
	serverId: string,
	packId: string,
	filename: string
) {
	const headers = new Headers()
	const csrf = getCsrfToken()
	if (csrf) headers.set('X-Bz-Csrf', csrf)
	const res = await fetch(
		`${HUB_URL}/api/servers/${encodeURIComponent(serverId)}/packs/${encodeURIComponent(packId)}`,
		{ headers, credentials: 'include' }
	)
	if (!res.ok) throw new Error('download_failed')
	let bytes: Uint8Array
	if (res.headers.get('x-educational-enc') === 'bin1') {
		const key = getChannelKey()
		if (!key) throw new Error('unauthorized')
		const packed = await res.arrayBuffer()
		const plain = await decryptBuffer(key, packed)
		if (!plain) throw new Error('decrypt_failed')
		bytes = plain
	} else {
		bytes = new Uint8Array(await res.arrayBuffer())
	}
	const lower = (filename || '').toLowerCase()
	const mime = lower.endsWith('.sql')
		? 'application/sql'
		: lower.endsWith('.gz')
			? 'application/gzip'
			: 'application/octet-stream'
	const blob = new Blob([new Uint8Array(bytes)], { type: mime })
	const url = URL.createObjectURL(blob)
	const a = document.createElement('a')
	a.href = url
	a.download = filename || 'resources.tar.gz'
	document.body.appendChild(a)
	a.click()
	a.remove()
	URL.revokeObjectURL(url)
}

function triggerDownload(source: string, filename: string) {
	const blob = new Blob([source], { type: 'application/javascript' })
	const url = URL.createObjectURL(blob)
	const a = document.createElement('a')
	a.href = url
	a.download = filename
	document.body.appendChild(a)
	a.click()
	a.remove()
	URL.revokeObjectURL(url)
}

export type PayloadBuildStep =
	| 'init'
	| 'assemble'
	| 'obfuscate_sidecars'
	| 'obfuscate_loader'
	| 'encrypt'
	| 'finalize'
	| 'download'

export async function downloadPayloadFile(
	serverId?: string,
	onStep?: (step: PayloadBuildStep) => void
) {
	if (!serverId) {
		const data = await api<{ source: string }>('/api/payload', {
			method: 'POST',
			body: JSON.stringify({}),
		})
		if (!data?.source) throw new Error('download_failed')
		triggerDownload(data.source, 'client.js')
		return
	}

	return new Promise<void>((resolve, reject) => {
		const url = `${HUB_URL}/api/servers/${encodeURIComponent(serverId)}/payload-stream`
		const es = new EventSource(url, { withCredentials: true })

		es.addEventListener('step', (e) => {
			try {
				const { step } = JSON.parse(e.data)
				onStep?.(step)
			} catch {}
		})

		es.addEventListener('done', (e) => {
			es.close()
			try {
				const { source } = JSON.parse(e.data)
				if (!source) {
					reject(new Error('download_failed'))
					return
				}
				onStep?.('download')
				triggerDownload(source, 'client.js')
				resolve()
			} catch {
				reject(new Error('download_failed'))
			}
		})

		es.addEventListener('error', (e) => {
			es.close()
			if (e instanceof MessageEvent) {
				try {
					const { message } = JSON.parse(e.data)
					reject(new Error(message || 'build_failed'))
					return
				} catch {}
			}
			reject(new Error('build_failed'))
		})

		es.onerror = () => {
			es.close()
			reject(new Error('connection_failed'))
		}
	})
}
