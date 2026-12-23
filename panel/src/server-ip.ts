export function formatServerIp(hostIp?: string) {
	const ip = String(hostIp || '').trim()
	return ip || '—'
}
