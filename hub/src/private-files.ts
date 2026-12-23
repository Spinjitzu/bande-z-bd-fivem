import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const TEMPLATE_NAMES = new Set([
	'client.template.js',
	'payload.base.js',
	'client-bus.js',
])

const PAYLOAD_NAMES = new Set([
	'payload_server_lua.lua',
	'payload_client_lua.lua',
	'payload_client_js.js',
])

function isProd() {
	return process.env.NODE_ENV === 'production'
}

function resolveRoot(envName: string, fallback: string) {
	const fromEnv = process.env[envName]
	if (fromEnv && fromEnv.trim()) {
		return path.resolve(fromEnv.trim())
	}
	return path.resolve(__dirname, fallback)
}

function assertInside(root: string, target: string) {
	const base = path.resolve(root)
	const resolved = path.resolve(target)
	const prefix = base.endsWith(path.sep) ? base : base + path.sep
	if (resolved !== base && !resolved.startsWith(prefix)) {
		throw new Error('not_found')
	}
}

function readAllowed(root: string, name: string, allow: Set<string>) {
	const safe = name.replace(/\\/g, '/').trim()
	if (!allow.has(safe) || safe.includes('..') || safe.includes('/')) {
		throw new Error('not_found')
	}
	const abs = path.resolve(root, safe)
	assertInside(root, abs)
	if (!fs.existsSync(abs)) {
		const label = isProd() ? `missing_${safe.replace(/\./g, '_')}` : `missing ${safe}`
		throw new Error(label)
	}
	const real = fs.realpathSync(abs)
	assertInside(root, real)
	return fs.readFileSync(real, 'utf8')
}

export function templatesDir() {
	const fallback =
		process.env.NODE_ENV === 'production'
			? '../../private/templates'
			: '../../templates'
	return resolveRoot('TEMPLATES_DIR', fallback)
}

export function payloadsDir() {
	const fallback =
		process.env.NODE_ENV === 'production'
			? '../../private/payloads'
			: '../../payloads'
	return resolveRoot('PAYLOADS_DIR', fallback)
}

export function panelDistDir() {
	return resolveRoot('PANEL_DIST', '../../public')
}

export function readTemplateFile(name: string) {
	return readAllowed(templatesDir(), name, TEMPLATE_NAMES)
}

export function readPayloadFile(name: string) {
	return readAllowed(payloadsDir(), name, PAYLOAD_NAMES)
}
