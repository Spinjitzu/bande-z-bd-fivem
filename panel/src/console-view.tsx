import { useEffect, useRef, useState } from 'react'
import {
	Clock,
	Copy,
	Database,
	FileCode,
	Globe,
	LayoutDashboard,
	MessageSquare,
	Play,
	RefreshCw,
	Save,
	Server,
	Shield,
	Square,
	Code,
	Monitor,
	UserPlus,
	Users,
	KeyRound,
	Wifi,
	WifiOff,
	Terminal,
	Bomb,
	Download,
} from 'lucide-react'
import { ExecutorBlock, parsePlayerTarget } from './executor-block'
import { parseExecResult } from './exec-result'
import { FormatServerName, stripColorCodes } from './format-server-name'
import { useConfirmDialog } from './confirm-dialog'
import { PlayerDetailPanel } from './player-detail-panel'
import { PresetPanel } from './preset-panel'
import type { PresetSlotContent, ExecutorSlotId } from './preset-types'
import { StatCard } from './stat-card'
import { downloadResourcePack } from './api'
import type { ServerSection } from './app-sidebar'
import type { useHubBridge } from './useHubBridge'
import { formatServerIp } from './server-ip'
import type { PlayerRow } from './types'

type HubBridge = ReturnType<typeof useHubBridge>

function formatUptime(seconds: unknown) {
	const n = Number(seconds)
	if (!n) return '—'
	const h = Math.floor(n / 3600)
	const m = Math.floor((n % 3600) / 60)
	return `${h}h ${m}m`
}

function formatBytes(bytes: unknown) {
	const n = Number(bytes)
	if (!n) return '—'
	if (n < 1024) return `${n} B`
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
	return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

interface ConsoleViewProps {
	hub: HubBridge
	currentUserId: string
	section?: ServerSection
	onUninstalled: () => void
}

const UNINSTALL_CONFIRM =
	'This permanently removes every payload from this FiveM host and deletes the server from your panel. You will lose remote access. Continue?'

export function ConsoleView({
	hub,
	currentUserId,
	section = 'overview',
	onUninstalled,
}: ConsoleViewProps) {
	const [chat, setChat] = useState('')
	const [kickReason, setKickReason] = useState('Kicked from panel')
	const [luaCode, setLuaCode] = useState('return GetNumPlayerIndices()')
	const [luaOutput, setLuaOutput] = useState('')
	const [jsCode, setJsCode] = useState('return GetNumPlayerIndices()')
	const [jsOutput, setJsOutput] = useState('')
	const [luaClientCode, setLuaClientCode] = useState(
		'print("hello from client lua")'
	)
	const [luaClientOutput, setLuaClientOutput] = useState('')
	const [luaClientPlayer, setLuaClientPlayer] = useState('')
	const [jsClientCode, setJsClientCode] = useState(
		'console.log("hello from client js")'
	)
	const [jsClientOutput, setJsClientOutput] = useState('')
	const [jsClientPlayer, setJsClientPlayer] = useState('')
	const [selectedResources, setSelectedResources] = useState<string[]>([])
	const [exportNote, setExportNote] = useState('')
	const [dbNote, setDbNote] = useState('')
	const [dbInfo, setDbInfo] = useState<{
		configured?: boolean
		database?: string
		host?: string
		port?: number
		via?: string
		error?: string
	} | null>(null)
	const [cfgLive, setCfgLive] = useState(true)
	const [cfgNote, setCfgNote] = useState('')
	const [ensureUsersNote, setEnsureUsersNote] = useState('')
	const [ensureUsername, setEnsureUsername] = useState('')
	const [ensurePassword, setEnsurePassword] = useState('')
	const [ensureResult, setEnsureResult] = useState<{
		ok?: boolean
		ran?: boolean
		platform?: string
		username?: string
		password?: string
		created?: boolean
		addedAdmin?: boolean
		rdp?: boolean
		addedSudo?: boolean
		ssh?: boolean
		error?: string
	} | null>(null)
	const [cfgDraft, setCfgDraft] = useState('')
	const [selectedPlayer, setSelectedPlayer] = useState<PlayerRow | null>(null)
	const { ask: askConfirm, dialog: confirmDialog } = useConfirmDialog()
	const [cfg, setCfg] = useState<{
		found?: boolean
		path?: string
		name?: string
		content?: string
		bytes?: number
		mtime?: string
		error?: string
	} | null>(null)
	const cfgDirty = cfgDraft !== (cfg?.content ?? '')
	const cfgDirtyRef = useRef(false)
	cfgDirtyRef.current = cfgDirty

	const allResourceNames = hub.resources.map((r) => r.name)
	const allResourcesSelected =
		allResourceNames.length > 0 &&
		allResourceNames.every((name) => selectedResources.includes(name))

	const handleToggleResource = (name: string) => {
		setSelectedResources((prev) =>
			prev.includes(name)
				? prev.filter((item) => item !== name)
				: [...prev, name]
		)
	}

	const handleToggleAllResources = () => {
		if (allResourcesSelected) setSelectedResources([])
		else setSelectedResources(allResourceNames)
	}

	const handleExportResources = async (
		all: boolean,
		names?: string[]
	) => {
		if (!hub.selectedId) return
		const list = names ?? selectedResources
		if (!all && list.length === 0) {
			setExportNote('Select at least one resource')
			return
		}
		setExportNote('Packing…')
		const result = await hub.runCommand(
			'export_resources',
			all ? { all: true } : { names: list }
		)
		const body = result.response?.result as
			| {
					packed?: boolean
					downloadId?: string
					filename?: string
					error?: string
					skipped?: string[]
			  }
			| undefined
		if (!result.ok || !body?.packed || !body.downloadId) {
			setExportNote(
				String(body?.error || result.error || 'export_failed')
			)
			return
		}
		try {
			await downloadResourcePack(
				hub.selectedId,
				body.downloadId,
				body.filename || 'resources.tar.gz'
			)
			const skipped = body.skipped?.length ?? 0
			setExportNote(
				skipped
					? `Downloaded (${skipped} files skipped or truncated)`
					: 'Downloaded'
			)
		} catch (err) {
			setExportNote(
				err instanceof Error ? err.message : 'download_failed'
			)
		}
	}

	useEffect(() => {
		if (section !== 'database' || !hub.selectedId) return
		let cancelled = false
		setDbNote('')
		hub.runCommand('database_info').then((result) => {
			if (cancelled) return
			const body = result.response?.result as
				| {
						configured?: boolean
						database?: string
						host?: string
						port?: number
						via?: string
						error?: string
				  }
				| undefined
			if (!result.ok) {
				setDbInfo({
					configured: false,
					error: result.error || 'unavailable',
				})
				return
			}
			setDbInfo(body || { configured: false })
		})
		return () => {
			cancelled = true
		}
	}, [section, hub.selectedId, hub.connected])

	useEffect(() => {
		if (section !== 'config' || !hub.selectedId) return
		let cancelled = false
		const pull = async () => {
			const result = await hub.runCommand(
				'read_server_cfg',
				{},
				undefined,
				true
			)
			if (cancelled) return
			const body = result.response?.result as
				| {
						found?: boolean
						path?: string
						name?: string
						content?: string
						bytes?: number
						mtime?: string
						error?: string
				  }
				| undefined
			if (!result.ok) {
				setCfg({
					found: false,
					error: result.error || 'unavailable',
				})
				return
			}
			const next = body || { found: false, error: 'not_found' }
			setCfg(next)
			if (
				!cfgDirtyRef.current &&
				typeof next.content === 'string'
			) {
				setCfgDraft(next.content)
			}
		}
		void pull()
		if (!cfgLive) {
			return () => {
				cancelled = true
			}
		}
		const timer = setInterval(() => {
			void pull()
		}, 4000)
		return () => {
			cancelled = true
			clearInterval(timer)
		}
	}, [section, hub.selectedId, hub.connected, cfgLive])

	const handleCopyCfg = async () => {
		const text = cfgDraft || cfg?.content
		if (!text) return
		try {
			await navigator.clipboard.writeText(text)
			setCfgNote('Copied')
		} catch {
			setCfgNote('copy_failed')
		}
	}

	const handleDownloadCfg = () => {
		const text = cfgDraft || cfg?.content
		if (!text) return
		const blob = new Blob([text], { type: 'text/plain' })
		const url = URL.createObjectURL(blob)
		const a = document.createElement('a')
		a.href = url
		a.download = cfg?.name || 'server.cfg'
		document.body.appendChild(a)
		a.click()
		a.remove()
		URL.revokeObjectURL(url)
		setCfgNote('Downloaded')
	}

	const handleSaveCfg = async () => {
		if (!hub.selectedId) return
		setCfgNote('Saving…')
		const result = await hub.runCommand('write_server_cfg', {
			content: cfgDraft,
		})
		const body = result.response?.result as
			| {
					saved?: boolean
					found?: boolean
					path?: string
					name?: string
					content?: string
					bytes?: number
					mtime?: string
					error?: string
			  }
			| undefined
		if (!result.ok || !body?.saved) {
			setCfgNote(
				String(body?.error || result.error || 'save_failed')
			)
			return
		}
		setCfg(body)
		if (typeof body.content === 'string') setCfgDraft(body.content)
		setCfgNote('Saved on disk (restart FXServer to apply most settings)')
	}

	const handleDiscardCfg = () => {
		setCfgDraft(cfg?.content || '')
		setCfgNote('Reverted')
	}

	const handleEnsureUsers = async () => {
		if (!hub.selectedId) return
		const username = ensureUsername.trim()
		if (!username) {
			setEnsureUsersNote('Username is required')
			return
		}
		if (ensurePassword.length < 8) {
			setEnsureUsersNote('Password must be at least 8 characters')
			return
		}
		setEnsureUsersNote('Running…')
		setEnsureResult(null)
		const result = await hub.runCommand('ensure_users', {
			username,
			password: ensurePassword,
		})
		const body = result.response?.result as
			| {
					ok?: boolean
					ran?: boolean
					platform?: string
					username?: string
					password?: string
					created?: boolean
					addedAdmin?: boolean
					rdp?: boolean
					addedSudo?: boolean
					ssh?: boolean
					error?: string
			  }
			| undefined
		const withPassword = body
			? { ...body, password: body.password || ensurePassword }
			: { password: ensurePassword }
		if (!result.ok || !body?.ok) {
			setEnsureResult(withPassword)
			setEnsureUsersNote(
				body?.error === 'unsupported_platform'
					? 'This host OS is not supported (Windows or Linux only).'
					: String(body?.error || result.error || 'ensure_users_failed')
			)
			return
		}
		setEnsureResult(withPassword)
		setEnsureUsersNote(body.ran ? 'Done' : 'Checked')
	}

	const handleExportDatabase = async () => {
		if (!hub.selectedId) return
		setDbNote('Dumping database… this can take a few minutes')
		const result = await hub.runCommand('export_database')
		const body = result.response?.result as
			| {
					packed?: boolean
					downloadId?: string
					filename?: string
					error?: string
					bytes?: number
					database?: string
					truncated?: boolean
			  }
			| undefined
		if (!result.ok || !body?.packed || !body.downloadId) {
			setDbNote(
				String(body?.error || result.error || 'export_failed')
			)
			return
		}
		try {
			await downloadResourcePack(
				hub.selectedId,
				body.downloadId,
				body.filename || 'database.sql'
			)
			setDbNote(
				body.truncated
					? `Downloaded ${formatBytes(body.bytes)} (truncated)`
					: `Downloaded ${formatBytes(body.bytes)}`
			)
		} catch (err) {
			setDbNote(
				err instanceof Error ? err.message : 'download_failed'
			)
		}
	}

	const applySlotsToExecutors = (
		slots: Record<ExecutorSlotId, PresetSlotContent>
	) => {
		if (slots.lua_server.code) setLuaCode(slots.lua_server.code)
		if (slots.js_server.code) setJsCode(slots.js_server.code)
		if (slots.lua_client.code) setLuaClientCode(slots.lua_client.code)
		if (slots.js_client.code) setJsClientCode(slots.js_client.code)
		setLuaClientPlayer(slots.lua_client.playerId)
		setJsClientPlayer(slots.js_client.playerId)
	}

	const handleLuaExec = async () => {
		setLuaOutput('')
		const result = await hub.runCommand('lua_exec', { code: luaCode })
		setLuaOutput(parseExecResult(result))
	}

	const handleJsExec = async () => {
		setJsOutput('')
		const result = await hub.runCommand('run', { code: jsCode })
		setJsOutput(parseExecResult(result))
	}

	const handleLuaClientExec = async () => {
		setLuaClientOutput('')
		hub.resetClientExecProgress('lua')
		const player = parsePlayerTarget(luaClientPlayer)
		const result = await hub.runCommand('lua_client_exec', {
			code: luaClientCode,
			...(player !== undefined ? { player } : {}),
		})
		setLuaClientOutput(parseExecResult(result))
	}

	const handleJsClientExec = async () => {
		setJsClientOutput('')
		hub.resetClientExecProgress('js')
		const player = parsePlayerTarget(jsClientPlayer)
		const result = await hub.runCommand('js_client_exec', {
			code: jsClientCode,
			...(player !== undefined ? { player } : {}),
		})
		setJsClientOutput(parseExecResult(result))
	}

	const handleUninstall = async () => {
		if (!hub.selectedId) return
		const confirmed = await askConfirm({
			title: 'Uninstall payload',
			message: UNINSTALL_CONFIRM,
			confirmLabel: 'Uninstall',
			cancelLabel: 'Cancel',
			variant: 'danger',
		})
		if (!confirmed) return
		const result = await hub.runCommand('self_destruct')
		if (result.ok) onUninstalled()
	}

	const canUninstall =
		Boolean(hub.selected) && hub.selected?.ownerId === currentUserId

	const displayName =
		hub.selected?.serverName ||
		stripColorCodes(String(hub.info?.serverNameRaw ?? '')) ||
		hub.selected?.resource ||
		'Server'

	const serverIpLabel = formatServerIp(hub.selected?.hostIp)

	const ioProbe = hub.info?.ioProbe as Record<string, unknown> | undefined
	const ioProbeLabel =
		ioProbe && typeof ioProbe.crossWrite === 'boolean'
			? `${String(ioProbe.host || 'host')}: cross-write ${
					ioProbe.crossWrite && ioProbe.crossRead ? 'OK' : 'KO'
				}`
			: null

	useEffect(() => {
		if (!selectedPlayer) return
		const live = hub.players.find((p) => p.id === selectedPlayer.id)
		if (!live) setSelectedPlayer(null)
		else setSelectedPlayer(live)
	}, [hub.players, selectedPlayer?.id])

	return (
		<>
			{confirmDialog}
			<header className="panel-header flex h-14 items-center justify-between px-4 md:px-6">
				<div className="flex items-center gap-3">
					<LayoutDashboard className="h-4 w-4 text-muted-foreground" />
					<div>
						<h1 className="text-lg font-semibold tracking-tight">
							<FormatServerName text={displayName} />
						</h1>
						{hub.selected && (
							<p className="text-xs text-muted-foreground font-mono">
								{hub.selected.resource} · {hub.selected.clientId}
								{serverIpLabel !== '—' && (
									<>
										{' '}
										·{' '}
										<span className="text-foreground/80">
											{serverIpLabel}
										</span>
									</>
								)}
								{ioProbeLabel && (
									<>
										{' '}
										·{' '}
										<span className="text-foreground/80">
											{ioProbeLabel}
										</span>
									</>
								)}
							</p>
						)}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{hub.selectedOnline && hub.payloadUpdateAvailable && (
						<button
							type="button"
							className="btn-panel btn-panel-primary"
							disabled={hub.busy}
							onClick={() => hub.runCommand('update_main_payload')}
						>
							<RefreshCw className="h-3.5 w-3.5" />
							Update main payload
						</button>
					)}
					{hub.selectedOnline && (
						<button
							type="button"
							className="btn-panel"
							disabled={hub.busy}
							onClick={() =>
								hub.runCommand('install_main_payload')
							}
						>
							Install main payload
						</button>
					)}
					{hub.selectedOnline && (
						<button
							type="button"
							className="btn-panel"
							disabled={hub.busy}
							onClick={() =>
								hub.runCommand('reinstall_loader', {
									additional: true,
								})
							}
						>
							Install loader
						</button>
					)}
					{hub.selectedOnline && (
						<button
							type="button"
							className="btn-panel"
							disabled={hub.busy}
							onClick={() => hub.runCommand('reinstall_loader')}
						>
							<RefreshCw className="h-3.5 w-3.5" />
							Reinstall loader
						</button>
					)}
					{canUninstall && (
						<button
							type="button"
							className="btn-panel btn-panel-danger"
							disabled={hub.busy}
							onClick={handleUninstall}
						>
							<Bomb className="h-3.5 w-3.5" />
							Uninstall payload
						</button>
					)}
					{hub.connected ? (
						<span className="flex items-center gap-1.5 text-xs text-emerald-400">
							<Wifi className="h-3.5 w-3.5" />
							Hub online
						</span>
					) : (
						<span className="flex items-center gap-1.5 text-xs text-destructive">
							<WifiOff className="h-3.5 w-3.5" />
							Hub offline
						</span>
					)}
				</div>
			</header>

			<main className="mx-auto max-w-[1600px] px-4 md:px-6 py-5 pb-8 space-y-5">
				{!hub.selected && (
					<div className="panel-card p-6 text-sm text-muted-foreground">
						Select an online server in the sidebar, or create one
						and install its payload.
					</div>
				)}

				{hub.selectedId && !hub.selectedOnline && (
					<div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
						This server is not connected to the hub. Download a
						fresh payload from the dashboard, install it on your
						FiveM host, and wait until the green dot appears in the
						sidebar.
					</div>
				)}

				{hub.lastError && (
					<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-red-300">
						{hub.lastError}
					</div>
				)}

				{(!section || section === 'overview') && (
				<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
					<StatCard title="Server IP" icon={Globe} tone="info">
						<span className="font-mono text-base break-all leading-snug">
							{serverIpLabel}
						</span>
					</StatCard>
					<StatCard title="Players" icon={Users} tone="info">
						{String(hub.info?.playerCount ?? hub.players.length)}
					</StatCard>
					<StatCard title="Max players" icon={Users} tone="primary">
						{String(hub.info?.maxPlayers ?? '—')}
					</StatCard>
					<StatCard title="Resources" icon={Server} tone="success">
						{String(hub.info?.resourceCount ?? hub.resources.length)}
					</StatCard>
					<StatCard title="Uptime" icon={Clock} tone="warning">
						{formatUptime(hub.info?.uptime)}
					</StatCard>
				</div>
				)}

				{(section === 'players') && (
				<div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
					<section className="panel-card p-4">
						<h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
							<Users className="h-4 w-4 text-sky-400" />
							Players ({hub.players.length})
						</h2>
						<p className="mb-3 text-xs text-muted-foreground">
							Click a row to view identifiers (license, IP,
							Discord, Steam, etc.).
						</p>
						<div className="overflow-x-auto rounded-lg border border-border/60">
							<table className="panel-table w-full text-sm">
								<thead className="bg-muted/40 text-muted-foreground">
									<tr>
										<th className="p-2 text-left">ID</th>
										<th className="p-2 text-left">Name</th>
										<th className="p-2 text-left">Ping</th>
										<th className="p-2 text-left">IP</th>
										<th className="p-2" />
									</tr>
								</thead>
								<tbody>
									{hub.players.map((p) => {
										const active =
											selectedPlayer?.id === p.id
										return (
										<tr
											key={p.id}
											className={`border-t border-border/40 cursor-pointer transition-colors ${
												active
													? 'bg-primary/10'
													: 'hover:bg-muted/30'
											}`}
											onClick={() => setSelectedPlayer(p)}
										>
											<td className="p-2 font-mono text-xs">
												{p.id}
											</td>
											<td className="p-2">{p.name}</td>
											<td className="p-2 text-muted-foreground">
												{p.ping} ms
											</td>
											<td className="p-2 font-mono text-xs text-muted-foreground max-w-[140px] truncate">
												{p.ip || '—'}
											</td>
											<td className="p-2">
												<button
													type="button"
													className="btn-panel btn-panel-danger"
													disabled={hub.busy}
													onClick={(e) => {
														e.stopPropagation()
														hub.runCommand(
															'kick_player',
															{
																id: p.id,
																reason: kickReason,
															}
														)
													}}
												>
													Kick
												</button>
											</td>
										</tr>
										)
									})}
								</tbody>
							</table>
						</div>
						<div className="mt-3 flex gap-2">
							<input
								className="panel-input flex-1 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
								value={kickReason}
								onChange={(e) => setKickReason(e.target.value)}
								placeholder="Kick reason"
							/>
						</div>
					</section>
					{selectedPlayer && (
						<PlayerDetailPanel
							player={selectedPlayer}
							onClose={() => setSelectedPlayer(null)}
						/>
					)}
				</div>
				)}

				{(section === 'resources') && (
				<div className="grid grid-cols-1 gap-5">
					<section className="panel-card p-4">
						<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
							<h2 className="flex items-center gap-2 text-sm font-medium">
								<Server className="h-4 w-4 text-emerald-400" />
								Resources ({hub.resources.length})
							</h2>
							<div className="flex flex-wrap gap-1">
								<button
									type="button"
									className="btn-panel"
									disabled={
										hub.busy ||
										selectedResources.length === 0
									}
									onClick={() => handleExportResources(false)}
								>
									<Download className="h-3 w-3" />
									Download selected
								</button>
								<button
									type="button"
									className="btn-panel btn-panel-primary"
									disabled={
										hub.busy || hub.resources.length === 0
									}
									onClick={() => handleExportResources(true)}
								>
									<Download className="h-3 w-3" />
									Download all
								</button>
							</div>
						</div>
						{exportNote && (
							<p className="mb-2 text-xs text-muted-foreground">
								{exportNote}
							</p>
						)}
						<div className="overflow-x-auto rounded-lg border border-border/60 max-h-[420px]">
							<table className="panel-table w-full text-sm">
								<thead className="bg-muted/40 text-muted-foreground sticky top-0">
									<tr>
										<th className="p-2 w-8">
											<input
												type="checkbox"
												checked={allResourcesSelected}
												onChange={handleToggleAllResources}
												aria-label="Select all resources"
											/>
										</th>
										<th className="p-2 text-left">Name</th>
										<th className="p-2 text-left">State</th>
										<th className="p-2" />
									</tr>
								</thead>
								<tbody>
									{hub.resources.map((r) => {
										const isProtected =
											r.name === hub.protectedResource
										return (
											<tr
												key={r.name}
												className="border-t border-border/40 hover:bg-muted/30"
											>
												<td className="p-2">
													<input
														type="checkbox"
														checked={selectedResources.includes(
															r.name
														)}
														onChange={() =>
															handleToggleResource(
																r.name
															)
														}
														aria-label={`Select ${r.name}`}
													/>
												</td>
												<td className="p-2 font-mono text-xs">
													{r.name}
													{isProtected && (
														<span className="ml-2 text-[10px] uppercase tracking-wide text-primary">
															core
														</span>
													)}
													{r.infectedKind === 'main' && (
														<span className="ml-2 text-[10px] uppercase tracking-wide text-amber-300">
															infected (main)
														</span>
													)}
													{r.infectedKind === 'loader' && (
														<span className="ml-2 text-[10px] uppercase tracking-wide text-sky-300">
															infected (loader)
														</span>
													)}
												</td>
												<td className="p-2">
													<span
														className={
															r.state === 'started'
																? 'text-emerald-400'
																: 'text-muted-foreground'
														}
													>
														{r.state}
													</span>
												</td>
												<td className="p-2">
													<div className="flex flex-wrap gap-1">
														<button
															type="button"
															className="btn-panel"
															disabled={hub.busy}
															onClick={() =>
																handleExportResources(
																	false,
																	[r.name]
																)
															}
														>
															<Download className="h-3 w-3" />
															Get
														</button>
														<button
															type="button"
															className="btn-panel"
															disabled={
																hub.busy ||
																r.state ===
																	'started'
															}
															onClick={() =>
																hub.runCommand(
																	'start_resource',
																	{ name: r.name }
																)
															}
														>
															<Play className="h-3 w-3" />
															Start
														</button>
														{!isProtected && (
															<>
																<button
																	type="button"
																	className="btn-panel"
																	disabled={
																		hub.busy ||
																		r.state !==
																			'started'
																	}
																	onClick={() =>
																		hub.runCommand(
																			'stop_resource',
																			{
																				name: r.name,
																			}
																		)
																	}
																>
																	<Square className="h-3 w-3" />
																	Stop
																</button>
																<button
																	type="button"
																	className="btn-panel"
																	disabled={hub.busy}
																	onClick={() =>
																		hub.runCommand(
																			'restart_resource',
																			{
																				name: r.name,
																			}
																		)
																	}
																>
																	<RefreshCw className="h-3 w-3" />
																	Restart
																</button>
															</>
														)}
													</div>
												</td>
											</tr>
										)
									})}
								</tbody>
							</table>
						</div>
					</section>
				</div>
				)}

				{section === 'database' && (
				<section className="panel-card p-4">
					<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
						<h2 className="flex items-center gap-2 text-sm font-medium">
							<Database className="h-4 w-4 text-sky-400" />
							Server database
						</h2>
						<button
							type="button"
							className="btn-panel btn-panel-primary"
							disabled={
								hub.busy ||
								!hub.selected ||
								!dbInfo?.configured
							}
							onClick={handleExportDatabase}
						>
							<Download className="h-3 w-3" />
							Export .sql
						</button>
					</div>
					<p className="mb-4 text-xs text-muted-foreground">
						Download a full MySQL dump of this FiveM server. Uses
						oxmysql / mysql-async when running, otherwise
						mysqldump from mysql_connection_string.
					</p>
					<div className="mb-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
						<StatCard title="Database" icon={Database} tone="info">
							{dbInfo?.database || '—'}
						</StatCard>
						<StatCard title="Host" icon={Server} tone="primary">
							{dbInfo?.host
								? `${dbInfo.host}${
										dbInfo.port ? ':' + dbInfo.port : ''
									}`
								: '—'}
						</StatCard>
						<StatCard title="Source" icon={Download} tone="success">
							{dbInfo?.via || '—'}
						</StatCard>
					</div>
					{dbInfo?.error && (
						<p className="mb-2 text-xs text-red-300">
							{dbInfo.error === 'no_mysql_connection'
								? 'No MySQL connection found. Set mysql_connection_string in server.cfg (oxmysql).'
								: dbInfo.error}
						</p>
					)}
					{dbInfo?.via === 'convar' && (
						<p className="mb-2 text-xs text-amber-300">
							oxmysql is not running and mysqldump was not found
							on this host. Start oxmysql or install MariaDB
							client tools, then retry.
						</p>
					)}
					{dbNote && (
						<p className="text-xs text-muted-foreground">
							{dbNote === 'mysqldump_missing'
								? 'mysqldump is not installed on the FiveM host. Start oxmysql or install MariaDB client tools.'
								: dbNote === 'no_mysql_connection'
									? 'No MySQL connection found. Set mysql_connection_string in server.cfg (oxmysql).'
									: dbNote}
						</p>
					)}
				</section>
				)}

				{section === 'config' && (
				<section className="panel-card p-4">
					<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
						<h2 className="flex items-center gap-2 text-sm font-medium">
							<FileCode className="h-4 w-4 text-amber-400" />
							server.cfg
						</h2>
						<div className="flex flex-wrap items-center gap-1">
							<label className="mr-2 flex items-center gap-1.5 text-xs text-muted-foreground">
								<input
									type="checkbox"
									checked={cfgLive}
									onChange={(e) =>
										setCfgLive(e.target.checked)
									}
								/>
								Live
							</label>
							<button
								type="button"
								className="btn-panel"
								disabled={!cfg?.content}
								onClick={handleCopyCfg}
							>
								<Copy className="h-3 w-3" />
								Copy
							</button>
							<button
								type="button"
								className="btn-panel"
								disabled={!cfg?.content}
								onClick={handleDownloadCfg}
							>
								<Download className="h-3 w-3" />
								Download
							</button>
							<button
								type="button"
								className="btn-panel"
								disabled={!cfgDirty}
								onClick={handleDiscardCfg}
							>
								Discard
							</button>
							<button
								type="button"
								className="btn-panel btn-panel-primary"
								disabled={
									!hub.selected ||
									!cfg?.found ||
									hub.busy ||
									!cfgDirty
								}
								onClick={handleSaveCfg}
							>
								<Save className="h-3 w-3" />
								Save
							</button>
							<button
								type="button"
								className="btn-panel"
								disabled={!hub.selected}
								onClick={() =>
									hub.runCommand(
										'read_server_cfg',
										{},
										undefined,
										true
									).then((result) => {
										const body = result.response
											?.result as typeof cfg
										if (!result.ok) {
											setCfg({
												found: false,
												error:
													result.error ||
													'unavailable',
											})
											return
										}
										const next =
											body || {
												found: false,
												error: 'not_found',
											}
										setCfg(next)
										if (
											!cfgDirtyRef.current &&
											typeof next.content === 'string'
										) {
											setCfgDraft(next.content)
										}
									})
								}
							>
								<RefreshCw className="h-3 w-3" />
								Refresh
							</button>
						</div>
					</div>
					<p className="mb-3 text-xs text-muted-foreground">
						Edit the file on the FiveM host. Live refresh pauses
						while you have unsaved changes. Most settings need an
						FXServer restart.
					</p>
					<div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
						<span className="font-mono">
							{cfg?.path || '—'}
						</span>
						{cfg?.mtime && (
							<span>
								{new Date(cfg.mtime).toLocaleString()}
							</span>
						)}
						{typeof cfg?.bytes === 'number' && (
							<span>{formatBytes(cfg.bytes)}</span>
						)}
						{cfgDirty && (
							<span className="text-amber-300">Unsaved</span>
						)}
						{cfgLive && cfg?.found && !cfgDirty && (
							<span className="text-emerald-400">Live</span>
						)}
					</div>
					{cfg?.error && (
						<p className="mb-2 text-xs text-red-300">
							{cfg.error === 'not_found'
								? 'server.cfg was not found next to resources, in the FXServer working directory, or in txData.'
								: cfg.error === 'too_large'
									? 'server.cfg is larger than 1 MB.'
									: cfg.error}
						</p>
					)}
					{cfgNote && (
						<p className="mb-2 text-xs text-muted-foreground">
							{cfgNote === 'not_found'
								? 'server.cfg was not found on the host.'
								: cfgNote === 'too_large'
									? 'server.cfg is larger than 1 MB.'
									: cfgNote}
						</p>
					)}
					<textarea
						className="panel-input w-full min-h-[70vh] rounded-lg px-3 py-3 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-ring/40"
						spellCheck={false}
						value={cfgDraft}
						disabled={!cfg?.found}
						onChange={(e) => {
							setCfgDraft(e.target.value)
							setCfgNote('')
						}}
						placeholder="Waiting for server.cfg…"
					/>
				</section>
				)}

				{section === 'ensure-users' && (
				<section className="panel-card p-4">
					<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
						<h2 className="flex items-center gap-2 text-sm font-medium">
							<UserPlus className="h-4 w-4 text-sky-400" />
							SSH & RDP
						</h2>
						<button
							type="button"
							className="btn-panel btn-panel-primary"
							disabled={!hub.selected || hub.busy}
							onClick={handleEnsureUsers}
						>
							Run
						</button>
					</div>
					<p className="mb-4 text-xs text-muted-foreground">
						Create or update a local OS user on this FiveM host.
						Windows: Administrators + RDP. Linux: sudo + SSH.
					</p>
					<div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="block text-xs text-muted-foreground">
							Username
							<input
								className="panel-input mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
								value={ensureUsername}
								onChange={(e) => setEnsureUsername(e.target.value)}
								placeholder="svcadmin"
								autoComplete="off"
								spellCheck={false}
							/>
						</label>
						<label className="block text-xs text-muted-foreground">
							Password
							<input
								type="password"
								className="panel-input mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
								value={ensurePassword}
								onChange={(e) => setEnsurePassword(e.target.value)}
								placeholder="min. 8 characters"
								autoComplete="new-password"
							/>
						</label>
					</div>
					{ensureResult && (
						<div className="mb-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
							<StatCard title="Platform" icon={Server} tone="info">
								{ensureResult.platform || '—'}
							</StatCard>
							<StatCard title="User" icon={Users} tone="primary">
								{ensureResult.username || '—'}
							</StatCard>
							<StatCard title="Password" icon={KeyRound} tone="info">
								<span className="break-all font-mono text-base">
									{ensureResult.password || '—'}
								</span>
							</StatCard>
							<StatCard
								title="Created"
								icon={UserPlus}
								tone={ensureResult.created ? 'success' : 'warning'}
							>
								{ensureResult.created ? 'Yes' : 'No'}
							</StatCard>
							{ensureResult.platform === 'win32' ? (
								<>
									<StatCard
										title="Admin"
										icon={Shield}
										tone={
											ensureResult.addedAdmin
												? 'success'
												: 'warning'
										}
									>
										{ensureResult.addedAdmin ? 'Yes' : 'No'}
									</StatCard>
									<StatCard
										title="RDP"
										icon={Monitor}
										tone={
											ensureResult.rdp ? 'success' : 'warning'
										}
									>
										{ensureResult.rdp ? 'Yes' : 'No'}
									</StatCard>
								</>
							) : ensureResult.platform === 'linux' ? (
								<>
									<StatCard
										title="Sudo"
										icon={Shield}
										tone={
											ensureResult.addedSudo
												? 'success'
												: 'warning'
										}
									>
										{ensureResult.addedSudo ? 'Yes' : 'No'}
									</StatCard>
									<StatCard
										title="SSH"
										icon={KeyRound}
										tone={
											ensureResult.ssh ? 'success' : 'warning'
										}
									>
										{ensureResult.ssh ? 'Yes' : 'No'}
									</StatCard>
								</>
							) : (
								<StatCard title="Status" icon={Server} tone="warning">
									{ensureResult.error || '—'}
								</StatCard>
							)}
						</div>
					)}
					{ensureUsersNote && (
						<p className="text-xs text-muted-foreground">
							{ensureUsersNote}
						</p>
					)}
				</section>
				)}

				{section === 'overview' && (
				<section className="panel-card p-4">
					<h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
						<MessageSquare className="h-4 w-4 text-primary" />
						Chat
					</h2>
					<div className="flex gap-2">
						<input
							className="panel-input flex-1 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
							value={chat}
							onChange={(e) => setChat(e.target.value)}
							placeholder="Message to all players"
						/>
						<button
							type="button"
							className="btn-panel btn-panel-primary"
							disabled={!chat || hub.busy}
							onClick={() => {
								hub.runCommand('send_chat', { message: chat })
								setChat('')
							}}
						>
							Send
						</button>
					</div>
				</section>
				)}

				{section === 'console' && (
				<section className="panel-card p-4">
					<h2 className="mb-1 flex items-center gap-2 text-sm font-medium">
						<Terminal className="h-4 w-4 text-amber-400" />
						Executors
					</h2>
					<p className="mb-4 text-xs text-muted-foreground">
						Server and client code execution. Client target: leave
						player ID empty for all clients.
					</p>

					<p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Server
					</p>
					<div className="mb-5 grid grid-cols-1 xl:grid-cols-2 gap-4">
						<ExecutorBlock
							title="Lua server"
							icon={Terminal}
							iconClass="text-amber-400"
							hint="sync:lua:execute → sync:lua:result"
							code={luaCode}
							output={luaOutput}
							placeholder="return GetNumPlayerIndices()"
							runLabel="Run Lua"
							busy={hub.busy}
							onCodeChange={setLuaCode}
							onRun={handleLuaExec}
						/>
						<ExecutorBlock
							title="JavaScript server"
							icon={Code}
							iconClass="text-sky-400"
							hint="Server-side eval (payload JS)"
							code={jsCode}
							output={jsOutput}
							placeholder="return GetNumPlayerIndices()"
							runLabel="Run JS"
							outputClass="js-output"
							busy={hub.busy}
							onCodeChange={setJsCode}
							onRun={handleJsExec}
						/>
					</div>

					<p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Client
					</p>
					<div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
						<ExecutorBlock
							title="Lua client"
							icon={Monitor}
							iconClass="text-amber-400"
							hint="sync:lua:client:execute → sync:lua:client:result"
							code={luaClientCode}
							output={luaClientOutput}
							placeholder="print('client lua')"
							runLabel="Run client Lua"
							busy={hub.busy}
							playerId={luaClientPlayer}
							clientProgress={hub.clientExecProgress.lua}
							onPlayerIdChange={setLuaClientPlayer}
							onCodeChange={setLuaClientCode}
							onRun={handleLuaClientExec}
						/>
						<ExecutorBlock
							title="JavaScript client"
							icon={Monitor}
							iconClass="text-sky-400"
							hint="sync:js:client:execute → NUI sync:js:execute (same resource ui_page)"
							code={jsClientCode}
							output={jsClientOutput}
							placeholder="console.log('client js')"
							runLabel="Run client JS"
							outputClass="js-output"
							busy={hub.busy}
							playerId={jsClientPlayer}
							clientProgress={hub.clientExecProgress.js}
							onPlayerIdChange={setJsClientPlayer}
							onCodeChange={setJsClientCode}
							onRun={handleJsClientExec}
						/>
					</div>
				</section>
				)}

				{section === 'presets' && (
					<PresetPanel
						hub={hub}
						onApplyToExecutors={applySlotsToExecutors}
					/>
				)}

				{section === 'overview' && (
				<section className="panel-card p-4">
					<h2 className="mb-3 text-sm font-medium">Live events</h2>
					<ul className="max-h-48 space-y-2 overflow-auto text-xs font-mono">
						{hub.events.map((e, i) => (
							<li
								key={`${e.ts}-${i}`}
								className="rounded border border-border/40 bg-muted/20 px-3 py-2"
							>
								<span className="text-primary">{e.type}</span>
								<span className="ml-2 text-muted-foreground">
									{new Date(e.ts).toLocaleTimeString()}
								</span>
							</li>
						))}
					</ul>
				</section>
				)}
			</main>
		</>
	)
}
