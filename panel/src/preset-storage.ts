import { api } from './api'
import type { ExecutionPreset } from './preset-types'

export async function loadPresets(): Promise<ExecutionPreset[]> {
	const data = await api<{ presets: ExecutionPreset[] }>('/api/presets')
	return data.presets
}

export async function upsertPreset(
	preset: ExecutionPreset
): Promise<ExecutionPreset[]> {
	await api('/api/presets', {
		method: 'POST',
		body: JSON.stringify(preset),
	})
	return loadPresets()
}

export async function deletePreset(id: string): Promise<ExecutionPreset[]> {
	await api(`/api/presets/${id}`, { method: 'DELETE' })
	return loadPresets()
}

export async function sharePreset(id: string, username: string) {
	return api(`/api/presets/${id}/share`, {
		method: 'POST',
		body: JSON.stringify({ username }),
	})
}

export async function downloadPayload() {
	const { downloadPayloadFile } = await import('./api')
	await downloadPayloadFile()
}
