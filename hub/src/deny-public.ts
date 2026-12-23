import path from 'node:path'
import type { NextFunction, Request, Response } from 'express'

const BLOCKED = [
	/(^|\/)\.env/i,
	/(^|\/)\.git/i,
	/(^|\/)templates(\/|$)/i,
	/(^|\/)payloads(\/|$)/i,
	/(^|\/)private(\/|$)/i,
	/(^|\/)fivem-extension(\/|$)/i,
	/\.(map|ts|tsx|md|sql|lua)$/i,
]

export function denySensitivePaths(
	req: Request,
	res: Response,
	next: NextFunction
) {
	const raw = decodeURIComponent(req.path || '')
	if (raw.includes('..') || raw.includes('\\')) {
		res.status(404).json({ error: 'not_found' })
		return
	}
	const normalized = path.posix.normalize(raw)
	if (BLOCKED.some((rule) => rule.test(normalized))) {
		res.status(404).json({ error: 'not_found' })
		return
	}
	next()
}

export function publicError(error: unknown, fallback: string) {
	const buildCode =
		error &&
		typeof error === 'object' &&
		(error as { name?: string }).name === 'BuildClientError' &&
		typeof (error as { code?: string }).code === 'string'
			? (error as { code: string }).code
			: null
	if (buildCode) {
		if (process.env.NODE_ENV === 'production') {
			return `${fallback}:${buildCode}`
		}
		const detail =
			error instanceof Error ? error.message : buildCode
		return `${fallback}: ${buildCode} (${detail})`
	}
	if (process.env.NODE_ENV === 'production') return fallback
	return error instanceof Error ? error.message : fallback
}
