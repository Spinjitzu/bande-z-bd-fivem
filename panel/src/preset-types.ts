export type ExecutorSlotId =
	| 'lua_server'
	| 'js_server'
	| 'lua_client'
	| 'js_client'

export interface PresetSlotContent {
	enabled: boolean
	code: string
	playerId: string
	/** Pause après cette étape, avant la suivante (ms) */
	delayAfterMs: number
}

export interface ExecutionPreset {
	id: string
	name: string
	order: ExecutorSlotId[]
	slots: Record<ExecutorSlotId, PresetSlotContent>
	/** Délai par défaut entre chaque étape si le slot n'a pas un délai propre */
	defaultDelayMs: number
	createdAt: number
	updatedAt: number
	ownerId?: string
	ownerName?: string
	isOwner?: boolean
	shared?: boolean
	canEdit?: boolean
}

export const EXECUTOR_SLOT_IDS: ExecutorSlotId[] = [
	'lua_server',
	'js_server',
	'lua_client',
	'js_client',
]

export const DEFAULT_EXECUTOR_ORDER: ExecutorSlotId[] = [
	...EXECUTOR_SLOT_IDS,
]

export interface SlotMeta {
	id: ExecutorSlotId
	label: string
	command: string
	isClient: boolean
	placeholder: string
}

export const SLOT_META: Record<ExecutorSlotId, SlotMeta> = {
	lua_server: {
		id: 'lua_server',
		label: 'Lua server',
		command: 'lua_exec',
		isClient: false,
		placeholder: 'return GetNumPlayerIndices()',
	},
	js_server: {
		id: 'js_server',
		label: 'JS server',
		command: 'run',
		isClient: false,
		placeholder: 'return GetNumPlayerIndices()',
	},
	lua_client: {
		id: 'lua_client',
		label: 'Lua client',
		command: 'lua_client_exec',
		isClient: true,
		placeholder: 'print("client lua")',
	},
	js_client: {
		id: 'js_client',
		label: 'JS client',
		command: 'js_client_exec',
		isClient: true,
		placeholder: 'console.log("client js")',
	},
}

export const DEFAULT_STEP_DELAY_MS = 0

export function createEmptySlots(): Record<ExecutorSlotId, PresetSlotContent> {
	return {
		lua_server: { enabled: false, code: '', playerId: '', delayAfterMs: 0 },
		js_server: { enabled: false, code: '', playerId: '', delayAfterMs: 0 },
		lua_client: { enabled: false, code: '', playerId: '', delayAfterMs: 0 },
		js_client: { enabled: false, code: '', playerId: '', delayAfterMs: 0 },
	}
}

export function normalizeSlotContent(
	slot: Partial<PresetSlotContent> | undefined
): PresetSlotContent {
	return {
		enabled: Boolean(slot?.enabled),
		code: slot?.code ?? '',
		playerId: slot?.playerId ?? '',
		delayAfterMs: Math.max(0, Number(slot?.delayAfterMs) || 0),
	}
}

export function normalizePresetSlots(
	slots: Partial<Record<ExecutorSlotId, Partial<PresetSlotContent>>> | undefined
): Record<ExecutorSlotId, PresetSlotContent> {
	const empty = createEmptySlots()
	if (!slots) return empty
	for (const id of EXECUTOR_SLOT_IDS) {
		empty[id] = normalizeSlotContent(slots[id])
	}
	return empty
}

export function normalizeOrder(order: ExecutorSlotId[]): ExecutorSlotId[] {
	const seen = new Set<ExecutorSlotId>()
	const next: ExecutorSlotId[] = []
	for (const id of order) {
		if (!EXECUTOR_SLOT_IDS.includes(id) || seen.has(id)) continue
		seen.add(id)
		next.push(id)
	}
	for (const id of EXECUTOR_SLOT_IDS) {
		if (!seen.has(id)) next.push(id)
	}
	return next
}
