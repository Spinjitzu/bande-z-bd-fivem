import { createHash } from 'node:crypto'
import { readTemplateFile } from './private-files.js'

let cached: string | null = null

export function getPayloadVersion() {
	if (cached) return cached
	const base = readTemplateFile('payload.base.js')
	cached = createHash('sha256').update(base, 'utf8').digest('hex').slice(0, 12)
	return cached
}
