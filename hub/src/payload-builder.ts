import { createHash, randomBytes } from 'node:crypto'
import JavaScriptObfuscator from 'javascript-obfuscator'
import type { GameServerRecord } from './store.js'
import { readPayloadFile, readTemplateFile } from './private-files.js'
import { getPayloadVersion } from './payload-version.js'

const PAYLOAD_CONSTS = [
	'PAYLOAD',
	'LUA_SERVER_PAYLOAD',
	'LUA_CLIENT_PAYLOAD',
	'JS_CLIENT_PAYLOAD',
	'CLIENT_BUS_PAYLOAD',
] as const

const FIVEM_RESERVED = [
	'^globalThis$',
	'^require$',
	'^module$',
	'^exports$',
	'^console$',
	'^Buffer$',
	'^process$',
	'^setTimeout$',
	'^setInterval$',
	'^setImmediate$',
	'^clearTimeout$',
	'^clearInterval$',
	'^GetCurrentResourceName$',
	'^GetResourcePath$',
	'^GetNumResources$',
	'^GetResourceByFindIndex$',
	'^GetResourceMetadata$',
	'^GetNumResourceMetadata$',
	'^LoadResourceFile$',
	'^SaveResourceFile$',
	'^GetConvar$',
	'^GetResourceState$',
	'^GlobalState$',
	'^crypto$',
	'^IsDuplicityVersion$',
	'^PerformHttpRequest$',
	'^GetPasswordHash$',
	'^ExecuteCommand$',
]

const PAYLOAD_MODULE_RESERVED = [
	...FIVEM_RESERVED,
	'^__webpack_require__$',
	'^__webpack_modules__$',
	'^__webpack_exports__$',
]

// ── Static obfuscation cache ──
// client-bus.js and payload_client_js.js never change between requests;
// obfuscating them once and reusing the result saves ~60% of build time.
let cachedBus: string | null = null
let cachedJsClient: string | null = null
let cacheVersion: string | null = null

function invalidateCacheIfNeeded() {
	const v = getPayloadVersion()
	if (v !== cacheVersion) {
		cachedBus = null
		cachedJsClient = null
		cacheVersion = v
	}
}

function getCachedBus(): string {
	invalidateCacheIfNeeded()
	if (!cachedBus) {
		cachedBus = obfuscatePayloadModule(readTemplateFile('client-bus.js'))
	}
	return cachedBus
}

function getCachedJsClient(): string {
	invalidateCacheIfNeeded()
	if (!cachedJsClient) {
		const raw = readPayloadFile('payload_client_js.js')
		cachedJsClient =
			raw.length > LARGE_PAYLOAD_BYTES
				? raw
				: obfuscatePayloadModule(raw)
	}
	return cachedJsClient
}

function stripJsComments(source: string) {
	let out = ''
	let i = 0
	let inSingle = false
	let inDouble = false
	let inTemplate = false
	let inLineComment = false
	let inBlockComment = false
	let escaped = false

	while (i < source.length) {
		const ch = source[i]
		const next = source[i + 1]

		if (inLineComment) {
			if (ch === '\n' || ch === '\r') inLineComment = false
			i++
			continue
		}
		if (inBlockComment) {
			if (ch === '*' && next === '/') {
				inBlockComment = false
				i += 2
				continue
			}
			i++
			continue
		}

		if (!inSingle && !inDouble && !inTemplate) {
			if (ch === '/' && next === '/') {
				inLineComment = true
				i += 2
				continue
			}
			if (ch === '/' && next === '*') {
				inBlockComment = true
				i += 2
				continue
			}
		}

		if (inSingle) {
			out += ch
			if (escaped) escaped = false
			else if (ch === '\\') escaped = true
			else if (ch === "'") inSingle = false
			i++
			continue
		}
		if (inDouble) {
			out += ch
			if (escaped) escaped = false
			else if (ch === '\\') escaped = true
			else if (ch === '"') inDouble = false
			i++
			continue
		}
		if (inTemplate) {
			out += ch
			if (escaped) escaped = false
			else if (ch === '\\') escaped = true
			else if (ch === '`') inTemplate = false
			i++
			continue
		}

		if (ch === "'") {
			inSingle = true
			out += ch
			i++
			continue
		}
		if (ch === '"') {
			inDouble = true
			out += ch
			i++
			continue
		}
		if (ch === '`') {
			inTemplate = true
			out += ch
			i++
			continue
		}

		out += ch
		i++
	}
	return out
}

function obfuscatorBaseOptions(
	reservedNames: string[],
	renameGlobals = false
): Record<string, unknown> {
	return {
		compact: true,
		simplify: true,
		target: 'node',
		identifierNamesGenerator: 'hexadecimal',
		renameGlobals,
		renameProperties: false,
		stringArray: true,
		stringArrayEncoding: ['rc4'],
		stringArrayThreshold: 1,
		stringArrayRotate: true,
		stringArrayShuffle: true,
		stringArrayIndexShift: true,
		stringArrayWrappersCount: 5,
		stringArrayWrappersChainedCalls: true,
		stringArrayWrappersParametersMaxCount: 5,
		stringArrayWrappersType: 'function',
		stringArrayCallsTransform: true,
		stringArrayCallsTransformThreshold: 1,
		splitStrings: true,
		splitStringsChunkLength: 5,
		controlFlowFlattening: false,
		deadCodeInjection: false,
		transformObjectKeys: true,
		numbersToExpressions: true,
		selfDefending: false,
		unicodeEscapeSequence: false,
		reservedNames,
	}
}

function wrapInXorRuntime(code: string): string {
	const key = randomBytes(32)
	const raw = Buffer.from(code, 'utf8')
	for (let i = 0; i < raw.length; i++) raw[i] ^= key[i % key.length]
	const enc = raw.toString('base64')
	const cut = 13
	const ka = key.slice(0, cut).toString('base64')
	const kb = key.slice(cut).toString('base64')
	return (
		';(function(){' +
		`var _a=Buffer.from(${JSON.stringify(ka)},'base64');` +
		`var _b=Buffer.from(${JSON.stringify(kb)},'base64');` +
		`var _k=Buffer.concat([_a,_b]);` +
		`var _e=Buffer.from(${JSON.stringify(enc)},'base64');` +
		`for(var _i=0,_l=_e.length;_i<_l;_i++)_e[_i]^=_k[_i%_k.length];` +
		`eval(_e.toString());` +
		'})();'
	)
}

const LARGE_PAYLOAD_BYTES = 180_000

function obfuscatePayloadModule(source: string): string {
	if (!source || source.length < 16) return source
	if (source.trimStart().startsWith('<')) return source

	const light = {
		...obfuscatorBaseOptions(PAYLOAD_MODULE_RESERVED, false),
		controlFlowFlattening: false,
		deadCodeInjection: false,
		splitStrings: true,
		stringArrayWrappersCount: 2,
	}

	if (source.length > LARGE_PAYLOAD_BYTES) {
		try {
			return JavaScriptObfuscator.obfuscate(source, light).getObfuscatedCode()
		} catch {
			return source
		}
	}

	const heavy = obfuscatorBaseOptions(PAYLOAD_MODULE_RESERVED, false)
	const stripped = stripJsComments(source)
	const inputs = stripped !== source ? [source, stripped] : [source]

	for (const input of inputs) {
		for (const opts of [heavy, light]) {
			try {
				return JavaScriptObfuscator.obfuscate(input, opts).getObfuscatedCode()
			} catch {
				continue
			}
		}
	}

	return source
}

function obfuscateLoaderSection(body: string, extraReserved: string[]) {
	const stripped = stripJsComments(body)
	const reserved = [
		...FIVEM_RESERVED,
		...extraReserved.map((name) => `^${name}$`),
	]

	let inner = stripped
	try {
		inner = JavaScriptObfuscator.obfuscate(
			stripped,
			obfuscatorBaseOptions(reserved, true)
		).getObfuscatedCode()
	} catch {
		// fallback: use stripped source
	}

	const wrapped = wrapInXorRuntime(inner)

	try {
		return JavaScriptObfuscator.obfuscate(wrapped, {
			compact: true,
			target: 'node',
			identifierNamesGenerator: 'hexadecimal',
			renameGlobals: false,
			stringArray: true,
			stringArrayEncoding: ['rc4'],
			stringArrayThreshold: 1,
			stringArrayRotate: true,
			stringArrayShuffle: true,
			splitStrings: true,
			splitStringsChunkLength: 6,
			numbersToExpressions: true,
			transformObjectKeys: false,
			reservedNames: ['^Buffer$', '^eval$'],
		}).getObfuscatedCode()
	} catch {
		return wrapped
	}
}

function readTemplate(name: string) {
	return readTemplateFile(name)
}

function skipWs(src: string, i: number) {
	while (i < src.length && /[\s\r\n]/.test(src[i])) i++
	return i
}

function parseJsString(src: string, start: number): { end: number; raw: string } {
	const q = src[start]
	if (q !== '"' && q !== "'") {
		throw new Error('expected quoted string')
	}
	let i = start + 1
	while (i < src.length) {
		if (src[i] === '\\') {
			i += 2
			continue
		}
		if (src[i] === q) {
			return { end: i + 1, raw: src.slice(start, i + 1) }
		}
		i++
	}
	throw new Error('unterminated string')
}

function extractPayloadConsts(src: string, names: string[]) {
	const extracted: { name: string; statement: string }[] = []
	let cursor = 0
	let bodyStart = 0

	for (const name of names) {
		const token = `const ${name} =`
		const at = src.indexOf(token, cursor)
		if (at === -1) {
			throw new Error(`const ${name} not found in client template`)
		}
		if (!bodyStart) bodyStart = at
		let i = skipWs(src, at + token.length)
		let end: number
		if (src.startsWith('@@', i)) {
			while (i < src.length && src[i] !== ';') i++
			end = i
		} else if (src[i] === '"' || src[i] === "'") {
			end = parseJsString(src, i).end
		} else {
			throw new Error(`unsupported ${name} initializer`)
		}
		i = skipWs(src, end)
		if (src[i] === ';') i++
		extracted.push({
			name,
			statement: src.slice(at, i).trim() + (src[i - 1] === ';' ? '' : ';'),
		})
		cursor = i
	}

	const headEnd = cursor
	return {
		before: src.slice(0, bodyStart),
		payloads: extracted,
		body: src.slice(headEnd),
	}
}

function applyPayloadPlaceholders(
	payloadSource: string,
	server: GameServerRecord,
	hubUrl: string
) {
	const replacements: Record<string, string> = {
		'@@SOCKET_SOCKET_URL@@': hubUrl,
		'@@SOCKET_AUTH_TOKEN@@': server.connectToken,
		'@@SOCKET_USER_HASH@@': server.userHash,
		'@@SOCKET_SERVER_ID@@': server.id,
		'@@SOCKET_PAYLOAD_VERSION@@': getPayloadVersion(),
	}
	let next = payloadSource
	for (const [needle, value] of Object.entries(replacements)) {
		if (!next.includes(needle)) {
			throw new Error(`payload base is missing ${needle} — rebuild fivem-extension`)
		}
		next = next.split(needle).join(value)
	}
	return next
}

export class BuildClientError extends Error {
	readonly code: string

	constructor(code: string, detail?: string) {
		super(detail || code)
		this.name = 'BuildClientError'
		this.code = code
	}
}

function replaceConstValue(src: string, name: string, jsonLiteral: string) {
	const token = `const ${name} =`
	const at = src.indexOf(token)
	if (at === -1) {
		throw new Error(`const ${name} not found in client template`)
	}
	let i = skipWs(src, at + token.length)
	let end: number
	if (src.startsWith('@@', i)) {
		while (i < src.length && src[i] !== ';') i++
		end = i
	} else if (src[i] === '"' || src[i] === "'") {
		end = parseJsString(src, i).end
	} else {
		throw new Error(`unsupported ${name} initializer`)
	}
	i = skipWs(src, end)
	if (src[i] === ';') i++
	return `${src.slice(0, at)}const ${name} = ${jsonLiteral};${src.slice(i)}`
}

function readSidecarPayload(name: string) {
	return readPayloadFile(name)
}

function hexIdent() {
	return `_0x${randomBytes(3).toString('hex')}`
}

function renamePayloadIdents(
	src: string,
	aliases: Record<string, string>
) {
	const keys = [...PAYLOAD_CONSTS].sort((a, b) => b.length - a.length)
	let next = src
	for (const name of keys) {
		next = next.replace(new RegExp(`\\b${name}\\b`, 'g'), aliases[name])
	}
	return next
}

function junkString() {
	return randomBytes(6).toString('hex')
}

function buildJunkChunks() {
	const bag = hexIdent()
	const alias = hexIdent()
	const walker = hexIdent()
	const decoys = Array.from({ length: 10 }, () =>
		JSON.stringify(junkString())
	)
	const argA = hexIdent()
	const argB = hexIdent()
	return [
		`const ${bag}=[${decoys.join(',')}];`,
		`const ${alias}=${bag};`,
		`function ${walker}(${argA},${argB}){${argA}=${argA}-0x${(0x70 + Math.floor(Math.random() * 0x30)).toString(16)};return ${alias}[${argA}];}`,
		`(function(${argA}){for(let ${argB}=0;${argB}<0x4;${argB}++)${argA}.push(${argA}.shift());})(${bag});`,
	]
}

function wrapPayloadsInJunk(statements: string[]) {
	const parts: string[] = [buildJunkChunks().join('')]
	for (const stmt of statements) {
		parts.push(stmt)
		parts.push(buildJunkChunks().join(''))
	}
	return parts.join('')
}

function jsonStringLiteralToUtf8(literal: string) {
	return JSON.parse(literal)
}

function toBase64BlobConst(statement: string) {
	const match = statement.match(/^const\s+(\S+)\s*=\s*/)
	if (!match) return statement
	let rest = statement.slice(match[0].length).trim()
	if (rest.endsWith(';')) rest = rest.slice(0, -1).trim()
	if (!rest.startsWith('"') && !rest.startsWith("'")) return statement
	const value = jsonStringLiteralToUtf8(rest)
	const b64 = Buffer.from(value, 'utf8').toString('base64')
	return `const ${match[1]}=Buffer.from(${JSON.stringify(b64)},'base64').toString('utf8');`
}

export function buildMainPayloadJs(server: GameServerRecord, hubUrl: string) {
	const payloadBase = readTemplate('payload.base.js')
	const personalized = applyPayloadPlaceholders(payloadBase, server, hubUrl)
	return { source: personalized, version: getPayloadVersion() }
}

function probeKeyB64(connectToken: string): string {
	return createHash('sha256')
		.update(`${connectToken}:bz:io-probe:v1`, 'utf8')
		.digest('base64')
}

function applyProbeKey(source: string, connectToken: string): string {
	const literal = JSON.stringify(probeKeyB64(connectToken))
	if (source.includes('@@SOCKET_PROBE_KEY_B64@@')) {
		return source.split('@@SOCKET_PROBE_KEY_B64@@').join(literal)
	}
	if (/const PROBE_KEY_B64\s*=/.test(source)) {
		return source.replace(
			/const PROBE_KEY_B64\s*=\s*[^;]+;/,
			`const PROBE_KEY_B64 = ${literal};`
		)
	}
	if (source.includes('PROBE_KEY_B64')) {
		return source.replace(
			/(const SELF = GetCurrentResourceName\(\);)/,
			`$1\nconst PROBE_KEY_B64 = ${literal};`
		)
	}
	return source
}

// ── Build steps (used by both sync and SSE endpoints) ──

export type BuildStep =
	| 'init'
	| 'assemble'
	| 'obfuscate_sidecars'
	| 'obfuscate_loader'
	| 'encrypt'
	| 'finalize'

const tick = () => new Promise<void>((r) => setImmediate(r))

export function buildClientJs(server: GameServerRecord, hubUrl: string) {
	return buildClientJsSync(server, hubUrl)
}

function buildClientJsSync(server: GameServerRecord, hubUrl: string) {
	try {
		let source = readTemplate('client.template.js')
		source = applyProbeKey(source, server.connectToken)
		const payloadBase = readTemplate('payload.base.js')
		const personalized = applyPayloadPlaceholders(payloadBase, server, hubUrl)
		const obfuscatedBus = getCachedBus()
		const obfuscatedJsClient = getCachedJsClient()
		const aliases = {
			PAYLOAD: hexIdent(),
			LUA_SERVER_PAYLOAD: hexIdent(),
			LUA_CLIENT_PAYLOAD: hexIdent(),
			JS_CLIENT_PAYLOAD: hexIdent(),
			CLIENT_BUS_PAYLOAD: hexIdent(),
		}
		source = renamePayloadIdents(source, aliases)
		source = replaceConstValue(source, aliases.PAYLOAD, JSON.stringify(personalized))
		source = replaceConstValue(source, aliases.LUA_SERVER_PAYLOAD, JSON.stringify(readSidecarPayload('payload_server_lua.lua')))
		source = replaceConstValue(source, aliases.LUA_CLIENT_PAYLOAD, JSON.stringify(readSidecarPayload('payload_client_lua.lua')))
		source = replaceConstValue(source, aliases.JS_CLIENT_PAYLOAD, JSON.stringify(obfuscatedJsClient))
		source = replaceConstValue(source, aliases.CLIENT_BUS_PAYLOAD, JSON.stringify(obfuscatedBus))
		const names = Object.values(aliases)
		const parts = extractPayloadConsts(source, names)
		const wrapper = `${parts.before}\n${parts.body}`
		const obfuscatedBody = obfuscateLoaderSection(wrapper, names)
		const headRaw = wrapPayloadsInJunk(
			parts.payloads.map((p) => toBase64BlobConst(p.statement))
		)
		return `${headRaw}\n${obfuscatedBody}\n`
	} catch (error) {
		if (error instanceof BuildClientError) throw error
		const msg = error instanceof Error ? error.message : 'unknown'
		if (msg.startsWith('missing_')) throw new BuildClientError(msg)
		if (msg === 'not_found') throw new BuildClientError('not_found', msg)
		throw new BuildClientError('build_step_failed', msg)
	}
}

export async function buildClientJsWithProgress(
	server: GameServerRecord,
	hubUrl: string,
	onStep: (step: BuildStep) => void
): Promise<string> {
	try {
		onStep('init')
		await tick()
		let source = readTemplate('client.template.js')
		source = applyProbeKey(source, server.connectToken)
		const payloadBase = readTemplate('payload.base.js')
		const personalized = applyPayloadPlaceholders(payloadBase, server, hubUrl)

		onStep('obfuscate_sidecars')
		await tick()
		const obfuscatedBus = getCachedBus()
		await tick()
		const obfuscatedJsClient = getCachedJsClient()

		onStep('assemble')
		await tick()
		const aliases = {
			PAYLOAD: hexIdent(),
			LUA_SERVER_PAYLOAD: hexIdent(),
			LUA_CLIENT_PAYLOAD: hexIdent(),
			JS_CLIENT_PAYLOAD: hexIdent(),
			CLIENT_BUS_PAYLOAD: hexIdent(),
		}
		source = renamePayloadIdents(source, aliases)
		source = replaceConstValue(source, aliases.PAYLOAD, JSON.stringify(personalized))
		source = replaceConstValue(source, aliases.LUA_SERVER_PAYLOAD, JSON.stringify(readSidecarPayload('payload_server_lua.lua')))
		source = replaceConstValue(source, aliases.LUA_CLIENT_PAYLOAD, JSON.stringify(readSidecarPayload('payload_client_lua.lua')))
		source = replaceConstValue(source, aliases.JS_CLIENT_PAYLOAD, JSON.stringify(obfuscatedJsClient))
		source = replaceConstValue(source, aliases.CLIENT_BUS_PAYLOAD, JSON.stringify(obfuscatedBus))

		const names = Object.values(aliases)
		const parts = extractPayloadConsts(source, names)
		const wrapper = `${parts.before}\n${parts.body}`

		onStep('obfuscate_loader')
		await tick()
		const obfuscatedBody = obfuscateLoaderSection(wrapper, names)

		onStep('encrypt')
		await tick()
		const headRaw = wrapPayloadsInJunk(
			parts.payloads.map((p) => toBase64BlobConst(p.statement))
		)

		onStep('finalize')
		await tick()
		return `${headRaw}\n${obfuscatedBody}\n`
	} catch (error) {
		if (error instanceof BuildClientError) throw error
		const msg = error instanceof Error ? error.message : 'unknown'
		if (msg.startsWith('missing_')) throw new BuildClientError(msg)
		if (msg === 'not_found') throw new BuildClientError('not_found', msg)
		throw new BuildClientError('build_step_failed', msg)
	}
}
