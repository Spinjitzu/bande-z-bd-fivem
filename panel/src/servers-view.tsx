import { useEffect, useState } from 'react'
import {
	Download,
	Share2,
	Trash2,
	Server,
	Wifi,
	WifiOff,
	Bomb,
} from 'lucide-react'
import { api, downloadPayloadFile, type PayloadBuildStep } from './api'
import { useConfirmDialog } from './confirm-dialog'
import { formatServerIp } from './server-ip'
import { PayloadProgress } from './payload-progress'
import type { ClientSummary, CommandResult, GameServer, ShareMember } from './types'

const UNINSTALL_CONFIRM =
	'This permanently removes every payload from this FiveM host and deletes the server from your panel. You will lose remote access. Continue?'

interface ServersViewProps {
	onlineIds: Set<string>
	clients: ClientSummary[]
	onOpenConsole: (serverId: string) => void
	onUninstall: (serverId: string) => Promise<CommandResult>
	reloadKey: number
}

export function ServersView({
	onlineIds,
	clients,
	onOpenConsole,
	onUninstall,
	reloadKey,
}: ServersViewProps) {
	const [servers, setServers] = useState<GameServer[]>([])
	const [error, setError] = useState('')
	const [shareUser, setShareUser] = useState('')
	const [activeId, setActiveId] = useState('')
	const [members, setMembers] = useState<ShareMember[]>([])
	const [busy, setBusy] = useState(false)
	const [buildStep, setBuildStep] = useState<PayloadBuildStep | null>(null)
	const [buildError, setBuildError] = useState<string | null>(null)
	const { ask: askConfirm, dialog: confirmDialog } = useConfirmDialog()

	const load = async () => {
		const data = await api<{ servers: GameServer[] }>('/api/servers')
		setServers(data.servers)
		if (!activeId && data.servers[0]) setActiveId(data.servers[0].id)
	}

	useEffect(() => {
		load().catch((err: Error) => setError(err.message))
		const timer = setInterval(() => {
			load().catch(() => undefined)
		}, 8000)
		return () => clearInterval(timer)
	}, [reloadKey])

	useEffect(() => {
		if (!activeId) return
		api<{ members: ShareMember[] }>(`/api/servers/${activeId}/members`)
			.then((data) => setMembers(data.members))
			.catch(() => setMembers([]))
	}, [activeId])

	const handleShare = async () => {
		if (!activeId || !shareUser.trim()) return
		setBusy(true)
		setError('')
		try {
			await api(`/api/servers/${activeId}/share`, {
				method: 'POST',
				body: JSON.stringify({ username: shareUser.trim() }),
			})
			setShareUser('')
			const data = await api<{ members: ShareMember[] }>(
				`/api/servers/${activeId}/members`
			)
			setMembers(data.members)
		} catch (err) {
			setError(err instanceof Error ? err.message : 'share_failed')
		} finally {
			setBusy(false)
		}
	}

	const handleRevoke = async (shareId: string) => {
		if (!activeId) return
		await api(`/api/servers/${activeId}/share/${shareId}`, {
			method: 'DELETE',
		})
		setMembers((prev) => prev.filter((m) => m.shareId !== shareId))
	}

	const handleDelete = async (serverId: string) => {
		const confirmed = await askConfirm({
			title: 'Remove server',
			message:
				'Remove this server from the panel? The payload stays on the host and can reconnect unless you uninstall it while online.',
			confirmLabel: 'Remove',
			cancelLabel: 'Cancel',
			variant: 'danger',
		})
		if (!confirmed) return
		await api(`/api/servers/${serverId}`, { method: 'DELETE' })
		if (activeId === serverId) setActiveId('')
		await load()
	}

	const handleUninstall = async (serverId: string) => {
		if (!onlineIds.has(serverId)) {
			setError('The server must be online to uninstall the payload.')
			return
		}
		const confirmed = await askConfirm({
			title: 'Uninstall payload',
			message: UNINSTALL_CONFIRM,
			confirmLabel: 'Uninstall',
			cancelLabel: 'Cancel',
			variant: 'danger',
		})
		if (!confirmed) return
		setBusy(true)
		setError('')
		try {
			const result = await onUninstall(serverId)
			if (!result.ok) {
				setError(result.error ?? 'uninstall_failed')
				return
			}
			if (activeId === serverId) setActiveId('')
			await load()
		} catch (err) {
			setError(err instanceof Error ? err.message : 'uninstall_failed')
		} finally {
			setBusy(false)
		}
	}

	const handleDownload = async () => {
		setBusy(true)
		setError('')
		setBuildStep('init')
		setBuildError(null)
		let failed = false
		try {
			await downloadPayloadFile(activeId || undefined, (step) => {
				setBuildStep(step)
			})
		} catch (err) {
			failed = true
			const msg = err instanceof Error ? err.message : 'download_failed'
			setBuildError(msg)
			setError(msg)
		} finally {
			setBusy(false)
			if (!failed) setBuildStep(null)
		}
	}

	const selected = servers.find((s) => s.id === activeId) ?? null
	const selectedClient = selected
		? clients.find((c) => c.clientId === selected.id)
		: null
	const selectedServerIp =
		selected && onlineIds.has(selected.id)
			? formatServerIp(selectedClient?.hostIp)
			: '—'

	return (
		<>
			{confirmDialog}
			{buildStep && (
				<PayloadProgress
					currentStep={buildStep}
					error={buildError}
					onClose={() => {
						setBuildStep(null)
						setBuildError(null)
					}}
				/>
			)}
			<div className="mx-auto max-w-5xl space-y-5 px-4 py-5 md:px-6 animate-fade-in">
			<div className="panel-page-intro">
				<p className="text-muted-foreground">
					Download the payload and drop it on your host. The server
					appears here on first connection.
				</p>
			</div>

			<div className="flex justify-end">
				<button
					type="button"
					className="btn-panel btn-panel-primary"
					disabled={busy}
					onClick={handleDownload}
				>
					<Download className="h-4 w-4" />
					Download payload
				</button>
			</div>

			{error && (
				<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-red-300">
					{error}
				</div>
			)}

			{servers.length === 0 && (
				<div className="panel-card p-8 text-center animate-slide-up">
					<Server className="mx-auto mb-3 h-8 w-8 text-primary" />
					<p className="text-sm font-medium">Waiting for connection</p>
					<p className="mt-1 text-sm text-muted-foreground">
						Install the payload on your FiveM host. It will show up
						automatically once it comes online.
					</p>
				</div>
			)}

			<div className="grid grid-cols-1 gap-3">
				{servers.map((server) => {
					const online = onlineIds.has(server.id)
					const client = clients.find(
						(c) => c.clientId === server.id
					)
					const serverIp = online
						? formatServerIp(client?.hostIp)
						: ''
					return (
						<button
							type="button"
							key={server.id}
							className={`panel-server-tile w-full p-4 text-left ${
								server.id === activeId ? 'active' : ''
							}`}
							onClick={() => setActiveId(server.id)}
						>
							<div className="flex items-start justify-between gap-3">
								<div className="flex items-center gap-2 min-w-0">
									<Server className="h-4 w-4 text-primary shrink-0" />
									<div className="min-w-0">
										<p className="truncate text-sm font-medium">
											{server.name}
										</p>
										<p className="font-mono text-[11px] text-muted-foreground">
											{server.id}
										</p>
									</div>
								</div>
								<span className="flex items-center gap-1 text-xs">
									{online ? (
										<>
											<Wifi className="h-3.5 w-3.5 text-emerald-400" />
											<span className="text-emerald-400">
												Online
											</span>
										</>
									) : (
										<>
											<WifiOff className="h-3.5 w-3.5 text-muted-foreground" />
											<span className="text-muted-foreground">
												Offline
											</span>
										</>
									)}
								</span>
							</div>
							<p className="mt-2 text-xs text-muted-foreground">
								Owner {server.ownerName}
								{server.isOwner ? '' : ' · shared'}
							</p>
							{serverIp && serverIp !== '—' && (
								<p className="mt-1 font-mono text-[10px] text-muted-foreground truncate">
									{serverIp}
								</p>
							)}
						</button>
					)
				})}
			</div>

			{selected && (
				<section className="panel-card space-y-4 p-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 className="text-sm font-medium">{selected.name}</h2>
							<p className="font-mono text-[11px] text-muted-foreground">
								{selected.id}
							</p>
							{selectedServerIp !== '—' && (
								<p className="mt-1 font-mono text-xs text-foreground/80">
									{selectedServerIp}
								</p>
							)}
						</div>
						<div className="flex flex-wrap gap-2">
							<button
								type="button"
								className="btn-panel"
								onClick={() => onOpenConsole(selected.id)}
							>
								Open console
							</button>
							{selected.isOwner && onlineIds.has(selected.id) && (
								<button
									type="button"
									className="btn-panel btn-panel-danger"
									disabled={busy}
									onClick={() => handleUninstall(selected.id)}
								>
									<Bomb className="h-3.5 w-3.5" />
									Uninstall payload
								</button>
							)}
							{selected.isOwner && (
								<button
									type="button"
									className="btn-panel btn-panel-danger"
									onClick={() => handleDelete(selected.id)}
								>
									<Trash2 className="h-3.5 w-3.5" />
									Forget
								</button>
							)}
						</div>
					</div>

					{selected.isOwner && (
						<div>
							<p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
								Team access
							</p>
							<div className="flex gap-2">
								<input
									className="panel-input flex-1 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
									value={shareUser}
									onChange={(e) => setShareUser(e.target.value)}
									placeholder="Username"
								/>
								<button
									type="button"
									className="btn-panel"
									disabled={busy || !shareUser.trim()}
									onClick={handleShare}
								>
									<Share2 className="h-3.5 w-3.5" />
									Grant
								</button>
							</div>
							<ul className="mt-3 space-y-2">
								{members.map((member) => (
									<li
										key={member.shareId}
										className="flex items-center justify-between rounded-lg border border-border/40 px-3 py-2 text-sm"
									>
										<span>{member.username}</span>
										<button
											type="button"
											className="btn-panel btn-panel-danger"
											onClick={() =>
												handleRevoke(member.shareId)
											}
										>
											Revoke
										</button>
									</li>
								))}
							</ul>
						</div>
					)}
				</section>
			)}
		</div>
		</>
	)
}
