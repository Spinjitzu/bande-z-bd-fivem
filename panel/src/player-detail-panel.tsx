import { Copy, X } from 'lucide-react'
import type { PlayerRow } from './types'

interface PlayerDetailPanelProps {
	player: PlayerRow
	onClose: () => void
}

const IDENTIFIER_FIELDS: {
	key: keyof PlayerRow
	label: string
}[] = [
	{ key: 'ip', label: 'IP' },
	{ key: 'license', label: 'License' },
	{ key: 'license2', label: 'License 2' },
	{ key: 'steam', label: 'Steam' },
	{ key: 'discord', label: 'Discord' },
	{ key: 'fivem', label: 'FiveM' },
	{ key: 'xbl', label: 'Xbox Live' },
	{ key: 'live', label: 'Live' },
	{ key: 'guid', label: 'GUID' },
]

async function copyText(value: string) {
	if (!value) return
	try {
		await navigator.clipboard.writeText(value)
	} catch {
		/* ignore */
	}
}

function IdentifierRow({
	label,
	value,
	onCopy,
}: {
	label: string
	value: string
	onCopy: (value: string) => void
}) {
	if (!value) return null
	return (
		<div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
			<div className="flex items-center justify-between gap-2">
				<p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
					{label}
				</p>
				<button
					type="button"
					className="btn-panel shrink-0 px-2 py-1 text-[10px]"
					onClick={() => onCopy(value)}
				>
					<Copy className="h-3 w-3" />
				</button>
			</div>
			<p className="mt-1 break-all font-mono text-xs text-foreground">
				{value}
			</p>
		</div>
	)
}

export function PlayerDetailPanel({
	player,
	onClose,
}: PlayerDetailPanelProps) {
	const identifiers = player.identifiers ?? []
	const tokens = player.tokens ?? []

	const handleCopyAll = () => {
		const lines = [
			`ID: ${player.id}`,
			`Name: ${player.name}`,
			`Ping: ${player.ping} ms`,
			...IDENTIFIER_FIELDS.map(({ key, label }) => {
				const value = String(player[key] ?? '').trim()
				return value ? `${label}: ${value}` : ''
			}).filter(Boolean),
			identifiers.length
				? `Identifiers:\n${identifiers.join('\n')}`
				: '',
			tokens.length ? `Tokens:\n${tokens.join('\n')}` : '',
		].filter(Boolean)
		copyText(lines.join('\n'))
	}

	return (
		<section className="panel-card p-4">
			<div className="mb-4 flex items-start justify-between gap-3">
				<div className="min-w-0">
					<h3 className="truncate text-sm font-medium">{player.name}</h3>
					<p className="mt-1 text-xs text-muted-foreground">
						ID {player.id} · {player.ping} ms
					</p>
				</div>
				<div className="flex shrink-0 gap-1">
					<button
						type="button"
						className="btn-panel px-2 py-1 text-xs"
						onClick={handleCopyAll}
					>
						<Copy className="h-3.5 w-3.5" />
						Copy all
					</button>
					<button
						type="button"
						className="btn-panel px-2 py-1"
						onClick={onClose}
						aria-label="Close player details"
					>
						<X className="h-3.5 w-3.5" />
					</button>
				</div>
			</div>

			<div className="space-y-2">
				{IDENTIFIER_FIELDS.map(({ key, label }) => (
					<IdentifierRow
						key={key}
						label={label}
						value={String(player[key] ?? '').trim()}
						onCopy={copyText}
					/>
				))}
			</div>

			{identifiers.length > 0 && (
				<div className="mt-4">
					<p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
						All identifiers ({identifiers.length})
					</p>
					<ul className="space-y-1 rounded-lg border border-border/50 bg-muted/15 p-2">
						{identifiers.map((id) => (
							<li
								key={id}
								className="flex items-start justify-between gap-2 rounded px-1 py-0.5 text-xs"
							>
								<span className="break-all font-mono">{id}</span>
								<button
									type="button"
									className="btn-panel shrink-0 px-1.5 py-0.5"
									onClick={() => copyText(id)}
								>
									<Copy className="h-3 w-3" />
								</button>
							</li>
						))}
					</ul>
				</div>
			)}

			{tokens.length > 0 && (
				<div className="mt-4">
					<p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
						Tokens ({tokens.length})
					</p>
					<ul className="space-y-1 rounded-lg border border-border/50 bg-muted/15 p-2">
						{tokens.map((token, index) => (
							<li
								key={`${index}-${token.slice(0, 12)}`}
								className="flex items-start justify-between gap-2 rounded px-1 py-0.5 text-xs"
							>
								<span className="break-all font-mono">{token}</span>
								<button
									type="button"
									className="btn-panel shrink-0 px-1.5 py-0.5"
									onClick={() => copyText(token)}
								>
									<Copy className="h-3 w-3" />
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	)
}
