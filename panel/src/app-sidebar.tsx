import { useState } from 'react'
import {
	ChevronRight,
	Database,
	FileCode,
	LayoutDashboard,
	LogOut,
	Monitor,
	Package,
	Server,
	Shield,
	Terminal,
	UserPlus,
	Users,
	Wifi,
	WifiOff,
} from 'lucide-react'
import { FormatServerName } from './format-server-name'
import type { AuthUser } from './api'
import type { ClientSummary, GameServer } from './types'

export type ServerSection =
	| 'overview'
	| 'players'
	| 'resources'
	| 'database'
	| 'config'
	| 'ensure-users'
	| 'console'
	| 'presets'

export type AppRoute =
	| { view: 'dashboard' }
	| { view: 'server'; serverId: string; section: ServerSection }

const SECTIONS: {
	id: ServerSection
	label: string
	icon: typeof Users
}[] = [
	{ id: 'overview', label: 'Overview', icon: LayoutDashboard },
	{ id: 'players', label: 'Players', icon: Users },
	{ id: 'resources', label: 'Resources', icon: Package },
	{ id: 'database', label: 'Database', icon: Database },
	{ id: 'config', label: 'server.cfg', icon: FileCode },
	{ id: 'ensure-users', label: 'SSH & RDP', icon: UserPlus },
	{ id: 'console', label: 'Console', icon: Terminal },
	{ id: 'presets', label: 'Presets', icon: Monitor },
]

interface AppSidebarProps {
	user: AuthUser
	route: AppRoute
	servers: GameServer[]
	onlineIds: Set<string>
	clients: ClientSummary[]
	connected: boolean
	onRoute: (route: AppRoute) => void
	onLogout: () => void
}

export function AppSidebar({
	user,
	route,
	servers,
	onlineIds,
	clients,
	connected,
	onRoute,
	onLogout,
}: AppSidebarProps) {
	const activeServer =
		route.view === 'server' ? route.serverId : ''
	const [openId, setOpenId] = useState(activeServer)

	const visible = servers.length
		? servers
		: clients.map((c) => ({
				id: c.clientId,
				name: c.serverName || c.resource,
				ownerId: c.ownerId || '',
				ownerName: '',
				isOwner: true,
				userHash: '',
				createdAt: c.connectedAt,
			}))

	return (
		<aside className="relative z-10 w-64 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground flex flex-col">
			<div className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4">
				<div className="panel-brand-mark flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
					<Shield className="h-4 w-4" />
				</div>
				<div className="min-w-0">
					<p className="text-sm font-semibold leading-none">Bande Z (BD FIVEM)</p>
					<p className="truncate text-xs text-muted-foreground">
						{user.username}
					</p>
				</div>
			</div>

			<nav className="space-y-1 p-3">
				<button
					type="button"
					className={`btn-panel w-full justify-start ${
						route.view === 'dashboard' ? 'btn-panel-primary' : ''
					}`}
					onClick={() => onRoute({ view: 'dashboard' })}
				>
					<LayoutDashboard className="h-4 w-4" />
					Dashboard
				</button>
			</nav>

			<div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
				<p className="mb-2 px-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
					My Servers
				</p>
				{visible.length === 0 && (
					<p className="px-2 text-sm text-muted-foreground">
						No server yet
					</p>
				)}
				<ul className="space-y-1">
					{visible.map((server) => {
						const online = onlineIds.has(server.id)
						const open = openId === server.id
						const active =
							route.view === 'server' &&
							route.serverId === server.id
						return (
							<li key={server.id}>
								<button
									type="button"
									className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-sidebar-accent ${
										active ? 'bg-sidebar-accent' : ''
									}`}
									onClick={() => {
										setOpenId(open ? '' : server.id)
										onRoute({
											view: 'server',
											serverId: server.id,
											section: 'overview',
										})
									}}
								>
									<ChevronRight
										className={`h-3.5 w-3.5 shrink-0 transition-transform ${
											open ? 'rotate-90' : ''
										}`}
									/>
									<Server className="h-4 w-4 shrink-0 text-primary" />
									<span className="min-w-0 flex-1 truncate">
										<FormatServerName text={server.name} />
									</span>
									<span
										className={`h-1.5 w-1.5 shrink-0 rounded-full ${
											online
												? 'bg-emerald-400'
												: 'bg-muted-foreground/40'
										}`}
									/>
								</button>
								{open && (
									<ul className="mb-2 ml-6 mt-1 space-y-0.5 border-l border-sidebar-border pl-2">
										{SECTIONS.map((item) => {
											const Icon = item.icon
											const selected =
												active &&
												route.view === 'server' &&
												route.section === item.id
											return (
												<li key={item.id}>
													<button
														type="button"
														className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-sidebar-accent ${
															selected
																? 'bg-sidebar-accent text-foreground'
																: 'text-muted-foreground'
														}`}
														onClick={() =>
															onRoute({
																view: 'server',
																serverId: server.id,
																section: item.id,
															})
														}
													>
														<Icon className="h-3.5 w-3.5" />
														{item.label}
													</button>
												</li>
											)
										})}
									</ul>
								)}
							</li>
						)
					})}
				</ul>
			</div>

			<div className="border-t border-sidebar-border p-3">
				<div className="mb-2 flex items-center justify-between px-1 text-xs">
					{connected ? (
						<span className="flex items-center gap-1 text-emerald-400">
							<Wifi className="h-3 w-3" />
							Hub
						</span>
					) : (
						<span className="flex items-center gap-1 text-destructive">
							<WifiOff className="h-3 w-3" />
							Hub
						</span>
					)}
				</div>
				<button
					type="button"
					className="btn-panel w-full justify-start"
					onClick={onLogout}
				>
					<LogOut className="h-4 w-4" />
					Sign out
				</button>
			</div>
		</aside>
	)
}
