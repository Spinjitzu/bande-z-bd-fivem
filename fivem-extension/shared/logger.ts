/// <reference types="@citizenfx/server" />

import fs from 'node:fs'
import path from 'node:path'

const MAX_FILE = 2 * 1024 * 1024
const KEEP = 3
const FLUSH_MS = 3000
const BUF_CAP = 64
const MAX_FAILED = 200

let dir = ''
let fd: number | null = null
let written = 0
let buf: string[] = []
let timer: ReturnType<typeof setInterval> | null = null
let dead = false
let exitHooked = false
const failedPaths = new Set<string>()

function isPermError(e: unknown): boolean {
	const c = (e as NodeJS.ErrnoException)?.code
	return c === 'EACCES' || c === 'EPERM' || c === 'EROFS' || c === 'ENOSPC'
}

function init(): boolean {
	if (dir) return true
	if (dead) return false
	try {
		const rp = GetResourcePath(GetCurrentResourceName())
		if (!rp) { dead = true; return false }
		dir = path.join(path.resolve(rp), 'logs')
		fs.mkdirSync(dir, { recursive: true })
		return true
	} catch (e: unknown) {
		if (isPermError(e)) dead = true
		return false
	}
}

function logFile(n = 0): string {
	return path.join(dir, n ? `bz.${n}.log` : 'bz.log')
}

function rotate(): void {
	if (fd !== null) { try { fs.closeSync(fd) } catch {} fd = null }
	for (let i = KEEP - 1; i >= 1; i--) {
		try { fs.renameSync(logFile(i - 1), logFile(i)) } catch {}
	}
	written = 0
}

function open(): boolean {
	if (fd !== null) return true
	if (!init()) return false
	try {
		fd = fs.openSync(logFile(), 'a')
		try { written = fs.fstatSync(fd).size } catch { written = 0 }
		return true
	} catch (e: unknown) {
		if (isPermError(e)) dead = true
		return false
	}
}

function flush(): void {
	if (!buf.length) return
	const chunk = buf.join('')
	buf.length = 0
	if (!open()) return
	try {
		written += fs.writeSync(fd!, chunk)
		if (written >= MAX_FILE) rotate()
	} catch (e: unknown) {
		try { if (fd !== null) fs.closeSync(fd) } catch {}
		fd = null
		if (isPermError(e)) dead = true
	}
}

function startTimer(): void {
	if (timer) return
	timer = setInterval(flush, FLUSH_MS)
	try { if (typeof timer === 'object' && timer.unref) timer.unref() } catch {}
	if (!exitHooked) {
		exitHooked = true
		try { process.on('exit', () => flush()) } catch {}
	}
}

function entry(level: string, msg: string, ctx?: string, stack?: string): void {
	if (dead) return
	const ts = new Date().toISOString()
	let line = `${ts} ${level}`
	if (ctx) line += ` [${ctx}]`
	line += ` ${msg}\n`
	if (stack) line += `  ${stack.replace(/\n/g, '\n  ')}\n`
	buf.push(line)
	startTimer()
	if (buf.length >= BUF_CAP) flush()
}

export function logInfo(msg: string, ctx?: string): void {
	entry('INF', msg, ctx)
}

export function logWarn(msg: string, ctx?: string): void {
	entry('WRN', msg, ctx)
}

export function logError(msg: string, ctx?: string, err?: unknown): void {
	entry('ERR', msg, ctx, err instanceof Error ? err.stack : undefined)
}

export function logFatal(msg: string, ctx?: string): void {
	entry('FTL', msg, ctx)
	flush()
}

export function markPathFailed(p: string): void {
	if (failedPaths.size < MAX_FAILED) failedPaths.add(p)
}

export function isPathFailed(p: string): boolean {
	return failedPaths.has(p)
}

export function flushLogs(): void {
	flush()
}
