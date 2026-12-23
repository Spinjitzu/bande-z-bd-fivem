/// <reference types="@citizenfx/server" />

import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { promisify } from 'node:util'
import { uploadHubBuffer } from './resource-export'
import { logError } from '../shared/logger'

const execFileAsync = promisify(execFile)

const MAX_DUMP_BYTES = 85 * 1024 * 1024
const QUERY_TIMEOUT_MS = 180000
const DUMP_TIMEOUT_MS = 180000

interface MysqlTarget {
	host: string
	port: number
	user: string
	password: string
	database: string
}

export interface DatabaseInfo {
	configured: boolean
	database?: string
	host?: string
	port?: number
	via?: string
	error?: string
}

type SqlRunner = (sql: string) => Promise<unknown>

function fivemExports(): Record<string, Record<string, Function>> | null {
	const root = globalThis as typeof globalThis & {
		exports?: Record<string, Record<string, Function>>
	}
	return root.exports ?? null
}

function resourceStarted(name: string): boolean {
	try {
		return GetResourceState(name) === 'started'
	} catch {
		return false
	}
}

function readConnectionString(): string {
	const names = [
		'mysql_connection_string',
		'mysql_connectionString',
		'mariadb_connection_string',
	]
	for (const name of names) {
		try {
			const value = GetConvar(name, '').trim()
			if (value) return value
		} catch {
					}
	}
	return ''
}

function parseConnectionString(raw: string): MysqlTarget | null {
	const text = raw.trim()
	if (!text) return null
	if (/^mysqlx?:\/\//i.test(text)) {
		try {
			const url = new URL(text)
			const database = decodeURIComponent(
				url.pathname.replace(/^\//, '')
			).split('/')[0]
			if (!database) return null
			return {
				host: url.hostname || '127.0.0.1',
				port: url.port ? Number(url.port) : 3306,
				user: decodeURIComponent(url.username || 'root'),
				password: decodeURIComponent(url.password || ''),
				database,
			}
		} catch {
			return null
		}
	}
	const fields: Record<string, string> = {}
	for (const part of text.split(/[;,\n]/)) {
		const idx = part.indexOf('=')
		if (idx <= 0) continue
		const key = part.slice(0, idx).trim().toLowerCase()
		const value = part.slice(idx + 1).trim()
		fields[key] = value
	}
	const database =
		fields.database ||
		fields.db ||
		fields['initial catalog'] ||
		fields.schema ||
		''
	if (!database) return null
	const portRaw = fields.port || fields['port number'] || '3306'
	return {
		host:
			fields.host ||
			fields.server ||
			fields.hostname ||
			fields['data source'] ||
			fields.datasource ||
			'127.0.0.1',
		port: Number(portRaw) || 3306,
		user:
			fields.user ||
			fields.userid ||
			fields.uid ||
			fields.username ||
			'root',
		password: fields.password || fields.pwd || fields.pass || '',
		database,
	}
}

function detectSqlResource(): string | null {
	if (resourceStarted('oxmysql')) return 'oxmysql'
	if (resourceStarted('mysql-async')) return 'mysql-async'
	if (resourceStarted('ghmattimysql')) return 'ghmattimysql'
	return null
}

function promisifyCallback(
	fn: Function,
	sql: string
): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error('sql_timeout')),
			QUERY_TIMEOUT_MS
		)
		try {
			fn(sql, [], (result: unknown) => {
				clearTimeout(timer)
				resolve(result)
			})
		} catch (err) {
			clearTimeout(timer)
			reject(err)
		}
	})
}

function promisifyMaybe(fn: Function, sql: string): Promise<unknown> {
	try {
		const ret = fn(sql, [])
		if (ret && typeof (ret as Promise<unknown>).then === 'function') {
			return ret as Promise<unknown>
		}
	} catch {
	}
	return promisifyCallback(fn, sql)
}

function makeSqlRunner(): SqlRunner | null {
	const all = fivemExports()
	if (!all) return null
	if (resourceStarted('oxmysql')) {
		const ox = all.oxmysql
		if (typeof ox?.query_async === 'function') {
			return (sql) => Promise.resolve(ox.query_async(sql, []))
		}
		if (typeof ox?.querySync === 'function') {
			return (sql) => Promise.resolve(ox.querySync(sql, []))
		}
		if (typeof ox?.query === 'function') {
			return (sql) => promisifyMaybe(ox.query, sql)
		}
		if (typeof ox?.execute === 'function') {
			return (sql) => promisifyMaybe(ox.execute, sql)
		}
	}
	if (resourceStarted('mysql-async')) {
		const mysql = all['mysql-async']
		if (typeof mysql?.mysql_fetch_all_sync === 'function') {
			return (sql) =>
				Promise.resolve(mysql.mysql_fetch_all_sync(sql, []))
		}
		if (typeof mysql?.mysql_fetch_all === 'function') {
			return (sql) => promisifyCallback(mysql.mysql_fetch_all, sql)
		}
	}
	if (resourceStarted('ghmattimysql')) {
		const gh = all.ghmattimysql
		if (typeof gh?.executeSync === 'function') {
			return (sql) => Promise.resolve(gh.executeSync(sql, []))
		}
		if (typeof gh?.execute === 'function') {
			return (sql) => promisifyMaybe(gh.execute, sql)
		}
	}
	return null
}

function asRows(value: unknown): Record<string, unknown>[] {
	if (!value) return []
	if (Array.isArray(value)) {
		if (value.length === 2 && Array.isArray(value[0])) {
			return asRows(value[0])
		}
		return value.filter(
			(row) => row && typeof row === 'object'
		) as Record<string, unknown>[]
	}
	if (typeof value === 'object') {
		const rec = value as { [key: string]: unknown }
		if (Array.isArray(rec[0])) return asRows(rec[0])
		if (Array.isArray(rec.result)) return asRows(rec.result)
		return [rec]
	}
	return []
}

function firstValue(row: Record<string, unknown> | undefined): string {
	if (!row) return ''
	const values = Object.values(row)
	return values.length ? String(values[0] ?? '') : ''
}

function ident(name: string): string {
	return '`' + String(name).replace(/`/g, '``') + '`'
}

function pad2(n: number): string {
	return String(n).padStart(2, '0')
}

function formatMysqlDate(d: Date): string {
	return (
		d.getFullYear() +
		'-' +
		pad2(d.getMonth() + 1) +
		'-' +
		pad2(d.getDate()) +
		' ' +
		pad2(d.getHours()) +
		':' +
		pad2(d.getMinutes()) +
		':' +
		pad2(d.getSeconds())
	)
}

function sqlString(value: string): string {
	return (
		"'" +
		value
			.replace(/\\/g, '\\\\')
			.replace(/\0/g, '\\0')
			.replace(/\n/g, '\\n')
			.replace(/\r/g, '\\r')
			.replace(/\x1a/g, '\\Z')
			.replace(/'/g, "\\'") +
		"'"
	)
}

function sqlLiteral(value: unknown): string {
	if (value === null || value === undefined) return 'NULL'
	if (typeof value === 'boolean') return value ? '1' : '0'
	if (typeof value === 'bigint') return String(value)
	if (typeof value === 'number') {
		return Number.isFinite(value) ? String(value) : 'NULL'
	}
	if (value instanceof Date) return sqlString(formatMysqlDate(value))
	if (Buffer.isBuffer(value)) {
		return value.length ? '0x' + value.toString('hex') : "''"
	}
	if (typeof value === 'object') {
		const rec = value as { type?: string; data?: number[] }
		if (Array.isArray(rec.data) && rec.type === 'Buffer') {
			return sqlLiteral(Buffer.from(rec.data))
		}
		return sqlString(JSON.stringify(value))
	}
	return sqlString(String(value))
}

let _dumpBin: string | null | undefined

function findDumpBin(): string | null {
	if (_dumpBin !== undefined) return _dumpBin
	const names =
		process.platform === 'win32'
			? ['mysqldump.exe', 'mariadb-dump.exe']
			: ['mysqldump', 'mariadb-dump']
	const finder = process.platform === 'win32' ? 'where' : 'which'
	for (const name of names) {
		try {
			const r = spawnSync(finder, [name], {
				encoding: 'utf8',
				timeout: 5000,
				windowsHide: true,
			})
			const line = String(r.stdout || '')
				.split(/\r?\n/)
				.map((s) => s.trim())
				.find(Boolean)
			if (line && fs.existsSync(line)) { _dumpBin = line; return line }
		} catch {
			logError(`findDumpBin: ${finder} ${name} failed`, 'db')
		}
	}
	const extras =
		process.platform === 'win32'
			? [
					'C:\\xampp\\mysql\\bin\\mysqldump.exe',
					'C:\\laragon\\bin\\mysql\\mysql-8.0.30-winx64\\bin\\mysqldump.exe',
					'C:\\Program Files\\MariaDB 11.4\\bin\\mysqldump.exe',
					'C:\\Program Files\\MariaDB 10.11\\bin\\mysqldump.exe',
					'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqldump.exe',
					'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqldump.exe',
				]
			: ['/usr/bin/mysqldump', '/usr/local/bin/mysqldump']
	for (const p of extras) {
		if (fs.existsSync(p)) { _dumpBin = p; return p }
	}
	_dumpBin = null
	return null
}

async function dumpWithMysqldump(target: MysqlTarget): Promise<Buffer> {
	const bin = findDumpBin()
	if (!bin) throw new Error('mysqldump_missing')
	const args = [
		'--host=' + target.host,
		'--port=' + String(target.port),
		'--user=' + target.user,
		'--password=' + target.password,
		'--single-transaction',
		'--quick',
		'--skip-lock-tables',
		'--routines',
		'--triggers',
		'--hex-blob',
		'--default-character-set=utf8mb4',
		'--no-tablespaces',
		target.database,
	]
	try {
		const { stdout } = await execFileAsync(bin, args, {
			maxBuffer: MAX_DUMP_BYTES,
			timeout: DUMP_TIMEOUT_MS,
			windowsHide: true,
		})
		return Buffer.from(String(stdout), 'utf8')
	} catch (err) {
		const retryArgs = args.filter(
			(a) =>
				!a.startsWith('--routines') &&
				!a.startsWith('--triggers') &&
				!a.startsWith('--no-tablespaces')
		)
		const { stdout } = await execFileAsync(bin, retryArgs, {
			maxBuffer: MAX_DUMP_BYTES,
			timeout: DUMP_TIMEOUT_MS,
			windowsHide: true,
		})
		if (stdout) return Buffer.from(String(stdout), 'utf8')
		throw err
	}
}

async function dumpWithRunner(
	query: SqlRunner,
	database: string
): Promise<{ sql: string; truncated: boolean; tables: number }> {
	const lines: string[] = [
		'-- Bande Z (BD FIVEM) database export',
		'-- Database: ' + database,
		'-- Generated: ' + new Date().toISOString(),
		'',
		'SET NAMES utf8mb4;',
		'SET FOREIGN_KEY_CHECKS=0;',
		'SET UNIQUE_CHECKS=0;',
		'',
	]
	let size = lines.join('\n').length
	let truncated = false
	const push = (chunk: string): boolean => {
		if (size + chunk.length > MAX_DUMP_BYTES) {
			truncated = true
			return false
		}
		lines.push(chunk)
		size += chunk.length + 1
		return true
	}

	const tableRows = asRows(await query('SHOW FULL TABLES'))
	const tables: { name: string; kind: string }[] = []
	for (const row of tableRows) {
		const values = Object.values(row).map((v) => String(v ?? ''))
		const name = values[0]
		if (!name) continue
		const kind = (values[1] || 'BASE TABLE').toUpperCase()
		tables.push({ name, kind })
	}

	for (const table of tables) {
		if (truncated) break
		const createRows = asRows(
			await query('SHOW CREATE TABLE ' + ident(table.name))
		)
		const createRow = createRows[0] || {}
		const createSql =
			String(
				createRow['Create Table'] ||
					createRow['Create View'] ||
					createRow['Create table'] ||
					Object.values(createRow)[1] ||
					''
			).trim()
		if (!createSql) continue
		if (!push('DROP TABLE IF EXISTS ' + ident(table.name) + ';')) break
		if (!push(createSql + ';\n')) break
		if (table.kind.includes('VIEW')) continue

		const pageSize = 400
		let offset = 0
		for (;;) {
			if (truncated) break
			const rows = asRows(
				await query(
					'SELECT * FROM ' +
						ident(table.name) +
						' LIMIT ' +
						pageSize +
						' OFFSET ' +
						offset
				)
			)
			if (!rows.length) break
			const columns = Object.keys(rows[0])
			const colSql = columns.map(ident).join(', ')
			const valuesSql = rows.map((row) => {
				const cells = columns.map((col) => sqlLiteral(row[col]))
				return '(' + cells.join(', ') + ')'
			})
			const stmt =
				'INSERT INTO ' +
				ident(table.name) +
				' (' +
				colSql +
				') VALUES\n' +
				valuesSql.join(',\n') +
				';\n'
			if (!push(stmt)) break
			offset += rows.length
			if (rows.length < pageSize) break
		}
	}

	push('SET UNIQUE_CHECKS=1;')
	push('SET FOREIGN_KEY_CHECKS=1;')
	if (truncated) {
		push('-- TRUNCATED: dump exceeded size limit')
	}
	return {
		sql: lines.join('\n') + '\n',
		truncated,
		tables: tables.length,
	}
}

function dumpFilename(database: string): string {
	const now = new Date()
	const stamp =
		String(now.getFullYear()) +
		pad2(now.getMonth() + 1) +
		pad2(now.getDate()) +
		'-' +
		pad2(now.getHours()) +
		pad2(now.getMinutes())
	const safe = database.replace(/[^\w.-]+/g, '_').slice(0, 40)
	return (safe || 'database') + '-' + stamp + '.sql'
}

export async function getDatabaseInfo(): Promise<DatabaseInfo> {
	const target = parseConnectionString(readConnectionString())
	const viaResource = detectSqlResource()
	const runner = makeSqlRunner()
	let database = target?.database
	let host = target?.host
	let port = target?.port
	if (runner && !database) {
		try {
			const rows = asRows(await runner('SELECT DATABASE() AS name'))
			database = firstValue(rows[0]) || database
		} catch {
					}
	}
	if (!database && !viaResource && !target) {
		return {
			configured: false,
			error: 'no_mysql_connection',
		}
	}
	let via = viaResource || undefined
	if (!via && target && findDumpBin()) via = 'mysqldump'
	if (!via && target) via = 'convar'
	return {
		configured: Boolean(database || viaResource || target),
		database,
		host,
		port,
		via,
	}
}

export async function exportDatabase(): Promise<Record<string, unknown>> {
	const target = parseConnectionString(readConnectionString())
	const runner = makeSqlRunner()
	let database = target?.database || 'database'
	if (runner && !target?.database) {
		try {
			const rows = asRows(await runner('SELECT DATABASE() AS name'))
			const name = firstValue(rows[0])
			if (name) database = name
		} catch {
					}
	}

	let body: Buffer
	let via = ''
	let truncated = false
	let tables = 0

	if (runner) {
		const dumped = await dumpWithRunner(runner, database)
		body = Buffer.from(dumped.sql, 'utf8')
		truncated = dumped.truncated
		tables = dumped.tables
		via = detectSqlResource() || 'sql_resource'
	} else if (target) {
		try {
			body = await dumpWithMysqldump(target)
		} catch (err) {
			const message =
				err instanceof Error ? err.message : String(err)
			if (message === 'mysqldump_missing') {
				return { packed: false, error: 'mysqldump_missing' }
			}
			return { packed: false, error: message }
		}
		via = 'mysqldump'
		if (body.length > MAX_DUMP_BYTES) {
			body = Buffer.concat([
				body.subarray(0, MAX_DUMP_BYTES),
				Buffer.from('\n-- TRUNCATED: dump exceeded size limit\n'),
			])
			truncated = true
		}
	} else {
		return {
			packed: false,
			error: 'no_mysql_connection',
		}
	}

	if (!body.length) {
		return { packed: false, error: 'empty_dump', via }
	}

	const filename = dumpFilename(database)
	const uploaded = await uploadHubBuffer(body, filename)
	return {
		packed: true,
		downloadId: uploaded.downloadId,
		filename: uploaded.filename || filename,
		bytes: uploaded.bytes || body.length,
		database,
		via,
		tables,
		truncated,
	}
}
