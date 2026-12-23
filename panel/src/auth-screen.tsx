import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Shield } from 'lucide-react'
import { authRequest } from './api'

interface AuthScreenProps {
	onSuccess: () => void
}

const ERRORS: Record<string, string> = {
	no_role: 'You need the required Discord role to access this panel.',
	no_guild: 'Join the Discord server first, then try again.',
	oauth_denied: 'Discord login was cancelled.',
	oauth_failed: 'Discord login failed. Try again.',
	bad_state: 'Login expired. Try again.',
	discord_not_configured: 'Discord login is not configured on the hub.',
	discord_error: 'Could not verify your Discord role. Try again.',
}

export function AuthScreen({ onSuccess }: AuthScreenProps) {
	const [passwordLogin, setPasswordLogin] = useState(false)
	const [discordReady, setDiscordReady] = useState(true)
	const [mode, setMode] = useState<'login' | 'register'>('login')
	const [username, setUsername] = useState('')
	const [password, setPassword] = useState('')
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	useEffect(() => {
		const params = new URLSearchParams(window.location.search)
		const code = params.get('error')
		if (code) {
			setError(ERRORS[code] || code)
			window.history.replaceState({}, '', '/')
		}
		fetch('/api/auth/methods', { credentials: 'include' })
			.then((res) => res.json())
			.then((data: { discord?: boolean; password?: boolean }) => {
				setDiscordReady(Boolean(data.discord))
				setPasswordLogin(Boolean(data.password))
			})
			.catch(() => {
				setDiscordReady(false)
			})
	}, [])

	const handleDiscord = () => {
		window.location.href = '/api/auth/discord'
	}

	const handleSubmit = async (event: React.FormEvent) => {
		event.preventDefault()
		if (!passwordLogin) return
		setError('')
		setBusy(true)
		try {
			const path =
				mode === 'login' ? '/api/auth/login' : '/api/auth/register'
			await authRequest(path, username, password)
			onSuccess()
		} catch (err) {
			setError(
				err instanceof Error ? err.message : 'hub_unreachable'
			)
		} finally {
			setBusy(false)
		}
	}

	return (
		<div className="min-h-screen w-screen bg-black relative overflow-hidden flex items-center justify-center">
			<div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-blue-700/40 via-blue-950/50 to-black" />
			<div className="pointer-events-none absolute inset-0 opacity-[0.03] mix-blend-soft-light" />
			<motion.div
				initial={{ opacity: 0, y: 20 }}
				animate={{ opacity: 1, y: 0 }}
				className="relative z-10 w-full max-w-md mx-4 rounded-2xl border border-white/10 bg-black/50 p-8 backdrop-blur-xl"
			>
				<div className="mb-6 flex items-center gap-3">
					<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
						<Shield className="h-5 w-5" />
					</div>
					<div>
						<h1 className="text-lg font-semibold text-white">
							Bande Z (BD FIVEM)
						</h1>
						<p className="text-xs text-white/50">
							Discord role required
						</p>
					</div>
				</div>

				{error && (
					<div className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
						{error}
					</div>
				)}

				<button
					type="button"
					className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 py-3 text-sm font-medium text-white hover:bg-[#4752c4] disabled:opacity-50"
					disabled={!discordReady || busy}
					onClick={handleDiscord}
				>
					<svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
						<path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
					</svg>
					Continue with Discord
				</button>
				<p className="mt-3 text-center text-xs text-white/40">
					Access is limited to members with the required role.
				</p>

				{passwordLogin && (
					<form onSubmit={handleSubmit} className="mt-6 space-y-3">
						<input
							className="panel-input w-full rounded-lg px-3 py-2 text-sm"
							value={username}
							onChange={(e) => setUsername(e.target.value)}
							placeholder="Username"
							autoComplete="username"
						/>
						<input
							className="panel-input w-full rounded-lg px-3 py-2 text-sm"
							type="password"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							placeholder="Password"
							autoComplete="current-password"
						/>
						<button
							type="submit"
							className="btn-panel btn-panel-primary w-full"
							disabled={busy}
						>
							{mode === 'login' ? 'Sign in' : 'Create account'}
						</button>
						<button
							type="button"
							className="w-full text-xs text-white/50"
							onClick={() =>
								setMode((m) =>
									m === 'login' ? 'register' : 'login'
								)
							}
						>
							{mode === 'login'
								? 'No account? Create one'
								: 'Already registered? Sign in'}
						</button>
					</form>
				)}
			</motion.div>
		</div>
	)
}
