import { useEffect, useState } from 'react'
import { api, type AuthUser } from './api'
import { AuthScreen } from './auth-screen'
import { ConsoleView } from './console-view'
import { ServersView } from './servers-view'
import { useHubBridge } from './useHubBridge'
import { AppSidebar, type AppRoute } from './app-sidebar'
import { establishChannel, clearChannel } from './session-channel'
import type { GameServer } from './types'

export function App() {
	const [user, setUser] = useState<AuthUser | null>(null)
	const [boot, setBoot] = useState(true)
	const [route, setRoute] = useState<AppRoute>({ view: 'dashboard' })
	const [serversEpoch, setServersEpoch] = useState(0)
	const [servers, setServers] = useState<GameServer[]>([])
	const hub = useHubBridge(Boolean(user))

	const bootSession = async () => {
		await establishChannel()
		const data = await api<{ user: AuthUser }>('/api/me')
		setUser(data.user)
	}

	useEffect(() => {
		bootSession()
			.catch(() => {
				clearChannel()
				setUser(null)
			})
			.finally(() => setBoot(false))
	}, [])

	useEffect(() => {
		if (!user) return
		api<{ servers: GameServer[] }>('/api/servers')
			.then((data) => setServers(data.servers))
			.catch(() => undefined)
	}, [user, serversEpoch])

	useEffect(() => {
		if (route.view === 'server') {
			hub.setSelectedId(route.serverId)
		}
	}, [route, hub.setSelectedId])

	const handleLogin = () => {
		setBoot(true)
		bootSession()
			.then(() => setServersEpoch((n) => n + 1))
			.catch(() => setUser(null))
			.finally(() => setBoot(false))
	}

	const handleLogout = async () => {
		try {
			await api('/api/auth/logout', { method: 'POST' })
		} catch {
			/* ignore */
		}
		clearChannel()
		setUser(null)
		setRoute({ view: 'dashboard' })
	}

	if (boot) {
		return (
			<div className="dark panel-shell flex min-h-svh items-center justify-center text-sm text-muted-foreground">
				Loading…
			</div>
		)
	}

	if (!user) {
		return <AuthScreen onSuccess={handleLogin} />
	}

	const onlineIds = new Set(hub.clients.map((c) => c.clientId))

	const handleUninstall = async (serverId: string) => {
		const result = await hub.runCommand('self_destruct', {}, serverId)
		if (result.ok) {
			setServersEpoch((n) => n + 1)
			setRoute({ view: 'dashboard' })
		}
		return result
	}

	return (
		<div className="dark panel-shell text-foreground bg-background">
			<div className="flex min-h-svh">
				<AppSidebar
					user={user}
					route={route}
					servers={servers}
					onlineIds={onlineIds}
					clients={hub.clients}
					connected={hub.connected}
					onRoute={setRoute}
					onLogout={handleLogout}
				/>

				<div className="panel-content flex-1 min-w-0">
					{route.view === 'dashboard' ? (
						<>
							<header className="panel-header flex h-14 items-center px-4 md:px-6">
								<h1 className="text-lg font-semibold tracking-tight">
									Welcome back, {user.username}
								</h1>
							</header>
							<ServersView
								onlineIds={onlineIds}
								clients={hub.clients}
								reloadKey={serversEpoch}
								onUninstall={handleUninstall}
								onOpenConsole={(id) => {
									hub.setSelectedId(id)
									setRoute({
										view: 'server',
										serverId: id,
										section: 'overview',
									})
								}}
							/>
						</>
					) : (
						<ConsoleView
							hub={hub}
							currentUserId={user.id}
							section={route.section}
							onUninstalled={() => {
								setServersEpoch((n) => n + 1)
								setRoute({ view: 'dashboard' })
							}}
						/>
					)}
				</div>
			</div>
		</div>
	)
}
