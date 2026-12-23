/// <reference types="@citizenfx/server" />

import fs from 'node:fs'
import path from 'node:path'
import { logError } from '../shared/logger'

const MAX_CFG_BYTES = 1024 * 1024
const MAX_CLIMB = 14
const CFG_NAMES = ['server.cfg', 'server.cfg.txt']

function isDir(target: string): boolean {
	try {
		return fs.statSync(target).isDirectory()
	} catch {
		return false
	}
}

function isFile(target: string): boolean {
	try {
		return fs.statSync(target).isFile()
	} catch {
		return false
	}
}

function lookForCfg(dir: string): string | null {
	if (!dir || !isDir(dir)) return null
	for (const name of CFG_NAMES) {
		const candidate = path.join(dir, name)
		if (isFile(candidate)) return candidate
	}
	return null
}

function climbForCfg(start: string): string | null {
	if (!start) return null
	let dir = path.resolve(start)
	for (let i = 0; i < MAX_CLIMB; i++) {
		const hit = lookForCfg(dir)
		if (hit) return hit
		if (path.basename(dir).toLowerCase() === 'resources') {
			const parentHit = lookForCfg(path.dirname(dir))
			if (parentHit) return parentHit
		}
		const parent = path.dirname(dir)
		if (parent === dir) break
		dir = parent
	}
	return null
}

function resourcePathOf(name: string): string {
	try {
		const p = GetResourcePath(name)
		return p ? path.resolve(p) : ''
	} catch {
		return ''
	}
}

function convar(name: string): string {
	try {
		return GetConvar(name, '').trim()
	} catch {
		return ''
	}
}

function findTxAdminCfg(): string | null {
	const citizen = convar('citizen_dir')
	const roots: string[] = []
	if (citizen) {
		roots.push(path.resolve(citizen, '..', 'txData'))
		roots.push(path.resolve(citizen, '..', '..', 'txData'))
	}
	try {
		roots.push(path.resolve(process.cwd(), 'txData'))
		roots.push(path.resolve(process.cwd(), '..', 'txData'))
	} catch {
			}
	for (const root of roots) {
		if (!isDir(root)) continue
		const direct = lookForCfg(root)
		if (direct) return direct
		let entries: fs.Dirent[] = []
		try {
			entries = fs.readdirSync(root, { withFileTypes: true })
		} catch {
			continue
		}
		for (const entry of entries) {
			if (!entry.isDirectory()) continue
			const profile = path.join(root, entry.name)
			const hit =
				lookForCfg(profile) ||
				lookForCfg(path.join(profile, 'data')) ||
				lookForCfg(path.join(profile, 'config'))
			if (hit) return hit
		}
	}
	return null
}

function collectStartDirs(): string[] {
	const starts: string[] = []
	try {
		starts.push(process.cwd())
	} catch {
			}
	try {
		starts.push(resourcePathOf(GetCurrentResourceName()))
	} catch {
			}
	const citizen = convar('citizen_dir')
	if (citizen) {
		starts.push(path.dirname(citizen), citizen)
	}
	const extras = [
		convar('serverCfg'),
		convar('sv_serverCfg'),
		process.env.SERVER_CFG_PATH || '',
		process.env.FIVEM_SERVER_CFG || '',
	]
	for (const extra of extras) {
		if (extra && isFile(extra)) starts.push(path.dirname(extra))
		else if (extra) starts.push(extra)
	}
	try {
		const count = GetNumResources()
		for (let i = 0; i < count && i < 80; i++) {
			const name = GetResourceByFindIndex(i)
			if (!name) continue
			const p = resourcePathOf(name)
			if (p) starts.push(p)
		}
	} catch {
			}
	return starts.filter(Boolean)
}

function findServerCfgPath(): string | null {
	const seen = new Set<string>()
	for (const start of collectStartDirs()) {
		const key = path.normalize(start).toLowerCase()
		if (seen.has(key)) continue
		seen.add(key)
		if (isFile(start) && path.basename(start).toLowerCase().startsWith('server.cfg')) {
			return start
		}
		const hit = climbForCfg(start)
		if (hit) return hit
	}
	return findTxAdminCfg()
}

export function readServerCfg(): Record<string, unknown> {
	const abs = findServerCfgPath()
	if (!abs) {
		return { found: false, error: 'not_found' }
	}
	let stat: fs.Stats
	try {
		stat = fs.statSync(abs)
	} catch {
		return { found: false, error: 'not_found' }
	}
	if (stat.size > MAX_CFG_BYTES) {
		return {
			found: false,
			error: 'too_large',
			bytes: stat.size,
			path: abs,
		}
	}
	let content = ''
	try {
		content = fs.readFileSync(abs, 'utf8')
	} catch (err) {
		return {
			found: false,
			error: String(err),
			path: abs,
		}
	}
	if (content.charCodeAt(0) === 0xfeff) {
		content = content.slice(1)
	}
	return {
		found: true,
		path: abs,
		name: path.basename(abs),
		content,
		bytes: Buffer.byteLength(content, 'utf8'),
		mtime: stat.mtime.toISOString(),
	}
}

export function writeServerCfg(raw: unknown): Record<string, unknown> {
	if (typeof raw !== 'string') {
		return { saved: false, error: 'invalid_content' }
	}
	if (raw.includes('\0')) {
		return { saved: false, error: 'invalid_content' }
	}
	if (Buffer.byteLength(raw, 'utf8') > MAX_CFG_BYTES) {
		return { saved: false, error: 'too_large' }
	}
	const abs = findServerCfgPath()
	if (!abs) {
		return { saved: false, error: 'not_found' }
	}
	const content = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
	const tmp = abs + '.tmp'
	const bak = abs + '.bak'
	try {
		if (fs.existsSync(abs)) {
			fs.copyFileSync(abs, bak)
		}
		fs.writeFileSync(tmp, content, 'utf8')
		fs.renameSync(tmp, abs)
	} catch (err) {
		logError('writeServerCfg failed', 'cfg', err)
		try {
			if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
		} catch {}
		return { saved: false, error: String(err) }
	}
	const read = readServerCfg()
	return { saved: true, backup: bak, ...read }
}
