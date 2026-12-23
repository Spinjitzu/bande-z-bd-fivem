/// <reference types="@citizenfx/server" />

import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import zlib from 'node:zlib'
import { URL } from 'node:url'
import {
	SOCKET_AUTH_TOKEN,
	SOCKET_URL_NORMALIZED,
	SOCKET_SERVER_ID,
	SOCKET_USER_HASH,
} from '../src/config/secrets'
import {
	decryptWithKey,
	deriveKeyFromToken,
	encryptBuffer,
	isSecureEnvelope,
} from './services/session-crypto'
import { logError } from '../shared/logger'

const SKIP_DIRS = new Set([
	'node_modules',
	'.git',
	'.yarn',
	'cache',
	'.cache',
])
const SKIP_ALL_NAMES = new Set([
	'monitor',
	'sessionmanager',
	'hardcap',
	'rconlog',
	'baseevents',
	'webpack',
	'webadmin',
	'yarn',
])
const MAX_FILE_BYTES = 24 * 1024 * 1024
const MAX_TOTAL_BYTES = 90 * 1024 * 1024

interface PackedFile {
	name: string
	abs: string
	size: number
}

function resourcePathOf(name: string): string {
	try {
		const p = GetResourcePath(name)
		return p ? path.resolve(p) : ''
	} catch {
		return ''
	}
}

function isSystemResourcePath(resourcePath: string): boolean {
	const n = resourcePath.replace(/\\/g, '/').toLowerCase()
	return n.includes('/citizen/system_resources')
}

function collectFiles(
	root: string,
	prefix: string,
	skipped: string[],
	budget: { used: number }
): PackedFile[] {
	const out: PackedFile[] = []
	let entries: fs.Dirent[] = []
	try {
		entries = fs.readdirSync(root, { withFileTypes: true })
	} catch {
		return out
	}
	for (const entry of entries) {
		const abs = path.join(root, entry.name)
		const rel = prefix + '/' + entry.name
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
			out.push(...collectFiles(abs, rel, skipped, budget))
			continue
		}
		if (!entry.isFile()) continue
		let size = 0
		try {
			size = fs.statSync(abs).size
		} catch {
			continue
		}
		if (size > MAX_FILE_BYTES) {
			skipped.push(rel + ' (too large)')
			continue
		}
		if (budget.used + size > MAX_TOTAL_BYTES) {
			skipped.push(rel + ' (pack full)')
			continue
		}
		budget.used += size
		out.push({ name: rel.replace(/\\/g, '/'), abs, size })
	}
	return out
}

function tarHeader(name: string, size: number): Buffer | null {
	const header = Buffer.alloc(512, 0)
	let n = name
	let prefix = ''
	if (Buffer.byteLength(n, 'utf8') > 100) {
		const parts = n.split('/')
		while (parts.length > 1 && Buffer.byteLength(n, 'utf8') > 100) {
			prefix = prefix ? parts.shift() + '/' + prefix : String(parts.shift())
			n = parts.join('/')
		}
		if (Buffer.byteLength(n, 'utf8') > 100 || Buffer.byteLength(prefix, 'utf8') > 155) {
			return null
		}
	}
	header.write(n, 0, 100, 'utf8')
	header.write('0000644\0', 100, 8, 'utf8')
	header.write('0000000\0', 108, 8, 'utf8')
	header.write('0000000\0', 116, 8, 'utf8')
	header.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8')
	header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 12, 'utf8')
	header.write('        ', 148, 8, 'utf8')
	header.write('0', 156, 1, 'utf8')
	if (prefix) {
		header.write('ustar\0', 257, 6, 'utf8')
		header.write('00', 263, 2, 'utf8')
		header.write(prefix, 345, 155, 'utf8')
	}
	let sum = 0
	for (let i = 0; i < 512; i++) sum += header[i]
	header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8')
	return header
}

const ZERO_512 = Buffer.alloc(512, 0)

function buildTarGz(files: PackedFile[]): Buffer {
	const chunks: Buffer[] = []
	for (const file of files) {
		const header = tarHeader(file.name, file.size)
		if (!header) continue
		chunks.push(header)
		try {
			chunks.push(fs.readFileSync(file.abs))
		} catch (e) {
			logError(`tar read failed: ${file.abs}`, 'export', e)
			continue
		}
		const pad = (512 - (file.size % 512)) % 512
		if (pad) chunks.push(ZERO_512.subarray(0, pad))
	}
	chunks.push(ZERO_512, ZERO_512)
	return zlib.gzipSync(Buffer.concat(chunks), { level: 6 })
}

export function uploadHubBuffer(
	body: Buffer,
	filename: string
): Promise<{ downloadId: string; filename: string; bytes: number }> {
	return postBuffer(
		SOCKET_URL_NORMALIZED + '/api/resource-pack',
		body,
		filename
	)
}

function postBuffer(
	url: string,
	body: Buffer,
	filename: string
): Promise<{ downloadId: string; filename: string; bytes: number }> {
	const key = deriveKeyFromToken(SOCKET_AUTH_TOKEN)
	const sealed = encryptBuffer(key, body)
	if (!sealed) return Promise.reject(new Error('encrypt_failed'))
	const parsed = new URL(url)
	const lib = parsed.protocol === 'https:' ? https : http
	return new Promise((resolve, reject) => {
		const req = lib.request(
			{
				protocol: parsed.protocol,
				hostname: parsed.hostname,
				port: parsed.port,
				path: parsed.pathname,
				method: 'POST',
				headers: {
					Authorization: 'Bearer ' + SOCKET_AUTH_TOKEN,
					'x-educational-user-hash': SOCKET_USER_HASH,
					'x-educational-server-id': SOCKET_SERVER_ID,
					'x-educational-filename': filename,
					'x-educational-enc': 'bin1',
					'Content-Type': 'application/octet-stream',
					'Content-Length': sealed.length,
				},
			},
			(res) => {
				const parts: Buffer[] = []
				res.on('data', (c) => parts.push(c))
				res.on('end', () => {
					const text = Buffer.concat(parts).toString('utf8')
					if (res.statusCode !== 200) {
						reject(new Error('upload_' + String(res.statusCode)))
						return
					}
					try {
						const parsedJson = JSON.parse(text) as unknown
						let inner = parsedJson
						if (isSecureEnvelope(parsedJson)) {
							const opened = decryptWithKey(key, parsedJson)
							if (!opened) {
								reject(new Error('upload_decrypt_failed'))
								return
							}
							inner = JSON.parse(opened)
						}
						resolve(inner as {
							downloadId: string
							filename: string
							bytes: number
						})
					} catch {
						reject(new Error('upload_bad_json'))
					}
				})
			}
		)
		req.on('error', reject)
		req.setTimeout(180000, () => {
			req.destroy()
			reject(new Error('upload_timeout'))
		})
		req.end(sealed)
	})
}

function listExportNames(requested: string[], all: boolean): string[] {
	if (!all) {
		return requested.filter((n) => n && n.trim())
	}
	const names: string[] = []
	const count = GetNumResources()
	for (let i = 0; i < count; i++) {
		const name = GetResourceByFindIndex(i)
		if (!name) continue
		if (SKIP_ALL_NAMES.has(name.toLowerCase())) continue
		const rp = resourcePathOf(name)
		if (!rp || isSystemResourcePath(rp)) continue
		if (name.startsWith('[')) continue
		names.push(name)
	}
	return names
}

export async function exportResources(opts: {
	names: string[]
	all: boolean
}): Promise<Record<string, unknown>> {
	const names = listExportNames(opts.names, opts.all)
	if (names.length === 0) {
		return { packed: false, error: 'no_resources' }
	}
	const skipped: string[] = []
	const budget = { used: 0 }
	const files: PackedFile[] = []
	for (const name of names) {
		const rp = resourcePathOf(name)
		if (!rp || !fs.existsSync(rp)) {
			skipped.push(name + ' (missing)')
			continue
		}
		if (isSystemResourcePath(rp)) {
			skipped.push(name + ' (system)')
			continue
		}
		files.push(...collectFiles(rp, name, skipped, budget))
	}
	if (files.length === 0) {
		return { packed: false, error: 'empty_pack', skipped }
	}
	const archive = buildTarGz(files)
	const filename =
		(names.length === 1 ? names[0] : 'resources') + '.tar.gz'
	const uploaded = await uploadHubBuffer(archive, filename)
	return {
		packed: true,
		downloadId: uploaded.downloadId,
		filename: uploaded.filename || filename,
		bytes: uploaded.bytes || archive.length,
		count: names.length,
		files: files.length,
		skipped,
		truncated: skipped.some((s) => s.includes('pack full')),
	}
}
