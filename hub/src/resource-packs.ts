import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { newId } from './session-crypto.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const packsDir = path.resolve(__dirname, '../data/packs')
const PACK_TTL_MS = 1000 * 60 * 60

interface PackMeta {
	id: string
	serverId: string
	filename: string
	bytes: number
	createdAt: number
}

const metas = new Map<string, PackMeta>()

function ensurePacksDir() {
	if (!fs.existsSync(packsDir)) {
		fs.mkdirSync(packsDir, { recursive: true })
	}
}

function packPath(id: string) {
	return path.join(packsDir, `${id}.tar.gz`)
}

function sweepExpired() {
	const now = Date.now()
	for (const [id, meta] of metas) {
		if (now - meta.createdAt < PACK_TTL_MS) continue
		try {
			if (fs.existsSync(packPath(id))) fs.unlinkSync(packPath(id))
		} catch {
			/* ignore */
		}
		metas.delete(id)
	}
}

export function saveResourcePack(
	serverId: string,
	filename: string,
	body: Buffer
): PackMeta {
	ensurePacksDir()
	sweepExpired()
	const id = newId()
	const safeName = filename.replace(/[^\w.\-]+/g, '_').slice(0, 80)
	fs.writeFileSync(packPath(id), body)
	const meta: PackMeta = {
		id,
		serverId,
		filename: safeName || 'resources.tar.gz',
		bytes: body.length,
		createdAt: Date.now(),
	}
	metas.set(id, meta)
	return meta
}

export function getResourcePack(id: string, serverId: string) {
	sweepExpired()
	const meta = metas.get(id)
	if (!meta || meta.serverId !== serverId) return null
	const file = packPath(id)
	if (!fs.existsSync(file)) {
		metas.delete(id)
		return null
	}
	return { meta, file }
}
