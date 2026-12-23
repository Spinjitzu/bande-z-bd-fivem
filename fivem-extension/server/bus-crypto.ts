import { createHash, createHmac, randomBytes } from 'node:crypto'

export interface BusEnvelope {
	v: 2
	iv: string
	ct: string
	mac: string
}

export const BUS_EXEC_EVENT = 'bz:x'
export const BUS_RESULT_EVENT = 'bz:y'
export const BUS_KEY_STATE = 'bz_sync_bus_k'
export const BUS_RESULT_LOCAL = '__bz:enc-result'

export function busKeyFromToken(token: string): Buffer {
	return createHash('sha256').update(`${token}|bz-bus-v1`, 'utf8').digest()
}

function keystream(key: Buffer, iv: Buffer, len: number): Buffer {
	const out = Buffer.alloc(len)
	let offset = 0
	let block = 0
	while (offset < len) {
		const counter = Buffer.alloc(4)
		counter.writeUInt32BE(block)
		const digest = createHash('sha256')
			.update(key)
			.update(iv)
			.update(counter)
			.digest()
		const n = Math.min(32, len - offset)
		digest.copy(out, offset, 0, n)
		offset += n
		block += 1
	}
	return out
}

function xorBuf(a: Buffer, b: Buffer): Buffer {
	const out = Buffer.alloc(a.length)
	for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i]
	return out
}

export function busEncrypt(key: Buffer, plaintext: string): BusEnvelope {
	const iv = randomBytes(16)
	const pt = Buffer.from(plaintext, 'utf8')
	const ct = xorBuf(pt, keystream(key, iv, pt.length))
	const mac = createHmac('sha256', key).update(iv).update(ct).digest()
	return {
		v: 2,
		iv: iv.toString('base64'),
		ct: ct.toString('base64'),
		mac: mac.toString('base64'),
	}
}

export function busDecrypt(key: Buffer, envelope: BusEnvelope): string | null {
	try {
		if (!envelope || envelope.v !== 2) return null
		const iv = Buffer.from(envelope.iv, 'base64')
		const ct = Buffer.from(envelope.ct, 'base64')
		const mac = Buffer.from(envelope.mac, 'base64')
		const expected = createHmac('sha256', key).update(iv).update(ct).digest()
		if (mac.length !== expected.length) return null
		if (!cryptoTimingSafeEqual(mac, expected)) return null
		const pt = xorBuf(ct, keystream(key, iv, ct.length))
		return pt.toString('utf8')
	} catch {
		return null
	}
}

function cryptoTimingSafeEqual(a: Buffer, b: Buffer): boolean {
	if (a.length !== b.length) return false
	let diff = 0
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
	return diff === 0
}

export function isBusEnvelope(value: unknown): value is BusEnvelope {
	if (!value || typeof value !== 'object') return false
	const item = value as Record<string, unknown>
	return (
		item.v === 2 &&
		typeof item.iv === 'string' &&
		typeof item.ct === 'string' &&
		typeof item.mac === 'string'
	)
}
