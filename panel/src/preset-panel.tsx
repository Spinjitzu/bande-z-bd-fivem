import { useCallback, useEffect, useState } from 'react'
import {
	ArrowDown,
	ArrowUp,
	Layers,
	PlayCircle,
	Save,
	Share2,
	Trash2,
} from 'lucide-react'
import { parsePlayerTarget } from './executor-block'
import { parseExecResult } from './exec-result'
import {
	createEmptySlots,
	DEFAULT_EXECUTOR_ORDER,
	DEFAULT_STEP_DELAY_MS,
	EXECUTOR_SLOT_IDS,
	normalizeOrder,
	normalizePresetSlots,
	SLOT_META,
	type ExecutorSlotId,
	type ExecutionPreset,
	type PresetSlotContent,
} from './preset-types'
import { deletePreset, loadPresets, sharePreset, upsertPreset } from './preset-storage'
import type { useHubBridge } from './useHubBridge'

type HubBridge = ReturnType<typeof useHubBridge>

interface PresetPanelProps {
	hub: HubBridge
	onApplyToExecutors?: (
		slots: Record<ExecutorSlotId, PresetSlotContent>
	) => void
}

function createPresetId(): string {
	if (typeof crypto !== 'undefined' && crypto.randomUUID) {
		return crypto.randomUUID()
	}
	return `preset-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

export function PresetPanel({ hub, onApplyToExecutors }: PresetPanelProps) {
	const [presets, setPresets] = useState<ExecutionPreset[]>([])
	const [selectedPresetId, setSelectedPresetId] = useState<string>('')
	const [presetName, setPresetName] = useState('')
	const [shareUser, setShareUser] = useState('')
	const [presetError, setPresetError] = useState('')
	const [defaultDelayMs, setDefaultDelayMs] = useState(DEFAULT_STEP_DELAY_MS)
	const [order, setOrder] = useState<ExecutorSlotId[]>(
		DEFAULT_EXECUTOR_ORDER
	)
	const [slots, setSlots] = useState(createEmptySlots)
	const [runLog, setRunLog] = useState('')
	const [running, setRunning] = useState(false)

	const busy = hub.busy || running

	const updateSlot = (
		id: ExecutorSlotId,
		patch: Partial<PresetSlotContent>
	) => {
		setSlots((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))
	}

	const moveInOrder = (id: ExecutorSlotId, direction: -1 | 1) => {
		setOrder((prev) => {
			const idx = prev.indexOf(id)
			if (idx === -1) return prev
			const target = idx + direction
			if (target < 0 || target >= prev.length) return prev
			const next = [...prev]
			next[idx] = next[target]
			next[target] = id
			return next
		})
	}

	const refreshPresets = useCallback(async () => {
		try {
			const list = await loadPresets()
			setPresets(list)
		} catch (err) {
			setPresetError(err instanceof Error ? err.message : 'preset_load_failed')
		}
	}, [])

	useEffect(() => {
		refreshPresets()
	}, [refreshPresets])

	const loadPresetIntoEditor = useCallback((preset: ExecutionPreset) => {
		setSelectedPresetId(preset.id)
		setPresetName(preset.name)
		setDefaultDelayMs(
			Math.max(0, Number(preset.defaultDelayMs) || DEFAULT_STEP_DELAY_MS)
		)
		setOrder(normalizeOrder(preset.order))
		setSlots(normalizePresetSlots(preset.slots))
		setRunLog('')
	}, [])

	const handleSelectPreset = (id: string) => {
		setSelectedPresetId(id)
		if (!id) return
		const preset = presets.find((p) => p.id === id)
		if (preset) loadPresetIntoEditor(preset)
	}

	const handleSavePreset = async () => {
		const name = presetName.trim()
		if (!name) return
		setPresetError('')

		const existing = presets.find((p) => p.id === selectedPresetId)
		const preset: ExecutionPreset = {
			id: selectedPresetId || createPresetId(),
			name,
			order: normalizeOrder(order),
			slots: { ...slots },
			defaultDelayMs: Math.max(0, Number(defaultDelayMs) || 0),
			createdAt: existing?.createdAt ?? Date.now(),
			updatedAt: Date.now(),
		}

		try {
			const next = await upsertPreset(preset)
			setPresets(next)
			setSelectedPresetId(preset.id)
		} catch (err) {
			setPresetError(err instanceof Error ? err.message : 'save_failed')
		}
	}

	const handleDeletePreset = async () => {
		if (!selectedPresetId) return
		setPresetError('')
		try {
			const next = await deletePreset(selectedPresetId)
			setPresets(next)
			setSelectedPresetId('')
			setPresetName('')
			setDefaultDelayMs(DEFAULT_STEP_DELAY_MS)
			setSlots(createEmptySlots())
			setOrder(DEFAULT_EXECUTOR_ORDER)
			setRunLog('')
		} catch (err) {
			setPresetError(err instanceof Error ? err.message : 'delete_failed')
		}
	}

	const handleSharePreset = async () => {
		if (!selectedPresetId || !shareUser.trim()) return
		setPresetError('')
		try {
			await sharePreset(selectedPresetId, shareUser.trim())
			setShareUser('')
		} catch (err) {
			setPresetError(err instanceof Error ? err.message : 'share_failed')
		}
	}

	const handleApplyToExecutors = () => {
		onApplyToExecutors?.(slots)
	}

	const handleExecuteAll = async () => {
		setRunLog('')
		setRunning(true)
		const lines: string[] = []

		const enabledOrder = order.filter(
			(id) => slots[id].enabled && slots[id].code.trim()
		)

		try {
			for (let i = 0; i < enabledOrder.length; i++) {
				const slotId = enabledOrder[i]
				const slot = slots[slotId]
				const meta = SLOT_META[slotId]
				lines.push(`▶ ${meta.label}…`)
				setRunLog(lines.join('\n'))

				if (slotId === 'lua_client') hub.resetClientExecProgress('lua')
				if (slotId === 'js_client') hub.resetClientExecProgress('js')

				const payload: Record<string, unknown> = { code: slot.code }
				if (meta.isClient) {
					const player = parsePlayerTarget(slot.playerId)
					if (player !== undefined) payload.player = player
				}

				const result = await hub.runCommand(meta.command, payload)
				const out = parseExecResult(result)
				const preview = out.split('\n')[0]
				lines.push(
					result.ok ? `✓ ${meta.label}: ${preview}` : `✗ ${meta.label}: ${out}`
				)
				setRunLog(lines.join('\n'))

				const stepDelay =
					slot.delayAfterMs > 0
						? slot.delayAfterMs
						: Math.max(0, Number(defaultDelayMs) || 0)

				if (stepDelay > 0 && i < enabledOrder.length - 1) {
					lines.push(`⏳ Pause ${stepDelay} ms avant la suite…`)
					setRunLog(lines.join('\n'))
					await sleep(stepDelay)
				}
			}

			if (lines.length === 0) {
				setRunLog('Aucun slot activé avec du code.')
			}
		} finally {
			setRunning(false)
		}
	}

	const enabledCount = EXECUTOR_SLOT_IDS.filter(
		(id) => slots[id].enabled && slots[id].code.trim()
	).length

	return (
		<div className="panel-card p-4 md:p-5">
			<h3 className="mb-1 flex items-center gap-2 text-sm font-medium">
				<Layers className="h-4 w-4 text-primary" />
				Payload presets
			</h3>
			<p className="mb-4 text-xs text-muted-foreground">
				Compose plusieurs exécuteurs, définis l&apos;ordre et les
				délais entre chaque étape, sauvegarde et lance tout en séquence.
			</p>

			<div className="mb-4 flex flex-wrap gap-2">
				<select
					className="panel-input min-w-[180px] rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
					value={selectedPresetId}
					onChange={(e) => handleSelectPreset(e.target.value)}
				>
					<option value="">— Preset —</option>
					{presets.map((p) => (
						<option key={p.id} value={p.id}>
							{p.shared ? `${p.name} (shared)` : p.name}
						</option>
					))}
				</select>
				<input
					className="panel-input min-w-[160px] flex-1 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
					value={presetName}
					onChange={(e) => setPresetName(e.target.value)}
					placeholder="Nom du preset"
				/>
				<button
					type="button"
					className="btn-panel btn-panel-primary inline-flex items-center gap-1.5"
					disabled={!presetName.trim()}
					onClick={handleSavePreset}
				>
					<Save className="h-3.5 w-3.5" />
					Sauvegarder
				</button>
				{selectedPresetId &&
					presets.find((p) => p.id === selectedPresetId)?.canEdit !==
						false && (
					<button
						type="button"
						className="btn-panel inline-flex items-center gap-1.5"
						onClick={handleDeletePreset}
					>
						<Trash2 className="h-3.5 w-3.5" />
						Supprimer
					</button>
				)}
				{onApplyToExecutors && (
					<button
						type="button"
						className="btn-panel"
						onClick={handleApplyToExecutors}
					>
						Appliquer aux exécuteurs
					</button>
				)}
			</div>

			{selectedPresetId &&
				presets.find((p) => p.id === selectedPresetId)?.isOwner && (
					<div className="mb-4 flex flex-wrap gap-2">
						<input
							className="panel-input min-w-[160px] flex-1 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
							value={shareUser}
							onChange={(e) => setShareUser(e.target.value)}
							placeholder="Share with username"
						/>
						<button
							type="button"
							className="btn-panel inline-flex items-center gap-1.5"
							disabled={!shareUser.trim()}
							onClick={handleSharePreset}
						>
							<Share2 className="h-3.5 w-3.5" />
							Share preset
						</button>
					</div>
				)}

			{presetError && (
				<p className="mb-3 text-sm text-destructive">{presetError}</p>
			)}

			<p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
				Ordre d&apos;exécution
			</p>
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<label className="text-xs text-muted-foreground">
					Délai par défaut entre étapes
				</label>
				<input
					type="number"
					min={0}
					step={100}
					className="panel-input w-28 rounded-lg px-2 py-1.5 text-sm font-mono outline-none focus:ring-2 focus:ring-ring/40"
					value={defaultDelayMs}
					onChange={(e) =>
						setDefaultDelayMs(Math.max(0, Number(e.target.value) || 0))
					}
				/>
				<span className="text-xs text-muted-foreground">ms</span>
			</div>
			<ul className="mb-4 space-y-1">
				{order.map((slotId, index) => {
					const meta = SLOT_META[slotId]
					const slot = slots[slotId]
					const active = slot.enabled && slot.code.trim()
					return (
						<li
							key={slotId}
							className="flex items-center gap-2 rounded-lg border border-border/40 bg-muted/10 px-2 py-1.5"
						>
							<span className="w-5 text-xs text-muted-foreground font-mono">
								{index + 1}.
							</span>
							<span
								className={`flex-1 text-sm ${
									active ? 'text-foreground' : 'text-muted-foreground'
								}`}
							>
								{meta.label}
								{!slot.enabled && ' (off)'}
								{slot.enabled && !slot.code.trim() && ' (vide)'}
							</span>
							<div className="flex items-center gap-1">
								<input
									type="number"
									min={0}
									step={100}
									className="panel-input w-20 rounded px-1.5 py-1 text-xs font-mono outline-none focus:ring-2 focus:ring-ring/40"
									value={slot.delayAfterMs}
									disabled={!slot.enabled}
									title="Pause après cette étape (ms). 0 = délai par défaut."
									onChange={(e) =>
										updateSlot(slotId, {
											delayAfterMs: Math.max(
												0,
												Number(e.target.value) || 0
											),
										})
									}
								/>
								<span className="text-[10px] text-muted-foreground">
									ms
								</span>
							</div>
							<button
								type="button"
								className="btn-panel p-1"
								disabled={index === 0}
								onClick={() => moveInOrder(slotId, -1)}
								aria-label="Monter"
							>
								<ArrowUp className="h-3.5 w-3.5" />
							</button>
							<button
								type="button"
								className="btn-panel p-1"
								disabled={index === order.length - 1}
								onClick={() => moveInOrder(slotId, 1)}
								aria-label="Descendre"
							>
								<ArrowDown className="h-3.5 w-3.5" />
							</button>
						</li>
					)
				})}
			</ul>

			<div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-4">
				{EXECUTOR_SLOT_IDS.map((slotId) => {
					const meta = SLOT_META[slotId]
					const slot = slots[slotId]
					return (
						<div
							key={slotId}
							className="rounded-lg border border-border/50 bg-muted/10 p-3"
						>
							<div className="mb-2 flex items-center gap-2">
								<input
									type="checkbox"
									className="rounded border-border"
									checked={slot.enabled}
									onChange={(e) =>
										updateSlot(slotId, {
											enabled: e.target.checked,
										})
									}
								/>
								<span className="text-sm font-medium">
									{meta.label}
								</span>
							</div>
							{meta.isClient && (
								<input
									className="panel-input mb-2 w-full rounded-lg px-2 py-1.5 text-xs font-mono outline-none focus:ring-2 focus:ring-ring/40"
									value={slot.playerId}
									onChange={(e) =>
										updateSlot(slotId, {
											playerId: e.target.value,
										})
									}
									placeholder="Player ID (vide = tous)"
								/>
							)}
							<textarea
								className="panel-input w-full rounded-lg px-2 py-1.5 text-xs font-mono outline-none focus:ring-2 focus:ring-ring/40"
								rows={3}
								value={slot.code}
								onChange={(e) =>
									updateSlot(slotId, { code: e.target.value })
								}
								placeholder={meta.placeholder}
								spellCheck={false}
							/>
						</div>
					)
				})}
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					className="btn-panel btn-panel-primary inline-flex items-center gap-2"
					disabled={busy || enabledCount === 0}
					onClick={handleExecuteAll}
				>
					<PlayCircle className="h-4 w-4" />
					Execute tout ({enabledCount})
				</button>
				{running && (
					<span className="text-xs text-muted-foreground">
						Exécution en cours…
					</span>
				)}
			</div>

			<pre
				className={`executor-output mt-3 text-xs ${runLog ? '' : 'empty'}`}
			>
				{runLog || 'Journal d\'exécution du preset…'}
			</pre>
		</div>
	)
}
