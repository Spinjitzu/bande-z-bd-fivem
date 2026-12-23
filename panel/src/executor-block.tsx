import type { LucideIcon } from 'lucide-react'
import type { ClientExecProgress } from './types'

interface ExecutorBlockProps {
	title: string
	icon: LucideIcon
	iconClass: string
	hint?: string
	code: string
	output: string
	placeholder: string
	runLabel: string
	outputClass?: string
	busy: boolean
	playerId?: string
	clientProgress?: ClientExecProgress
	onPlayerIdChange?: (value: string) => void
	onCodeChange: (value: string) => void
	onRun: () => void
}

export function ExecutorBlock({
	title,
	icon: Icon,
	iconClass,
	hint,
	code,
	output,
	placeholder,
	runLabel,
	outputClass = '',
	busy,
	playerId,
	clientProgress,
	onPlayerIdChange,
	onCodeChange,
	onRun,
}: ExecutorBlockProps) {
	return (
		<div className="rounded-xl border border-border/60 bg-muted/10 p-4">
			<h3 className="mb-1 flex items-center gap-2 text-sm font-medium">
				<Icon className={`h-4 w-4 ${iconClass}`} />
				{title}
			</h3>
			{hint && (
				<p className="mb-2 text-xs text-muted-foreground">{hint}</p>
			)}
			{onPlayerIdChange && (
				<input
					className="panel-input mb-2 w-full rounded-lg px-3 py-2 text-sm font-mono outline-none focus:ring-2 focus:ring-ring/40"
					value={playerId ?? ''}
					onChange={(e) => onPlayerIdChange(e.target.value)}
					placeholder="Player ID (empty = all clients)"
				/>
			)}
			<textarea
				className="panel-input w-full rounded-lg px-3 py-2 text-sm font-mono outline-none focus:ring-2 focus:ring-ring/40"
				rows={4}
				value={code}
				onChange={(e) => onCodeChange(e.target.value)}
				placeholder={placeholder}
				spellCheck={false}
			/>
			<div className="mt-2 flex flex-wrap items-center gap-2">
				<button
					type="button"
					className="btn-panel btn-panel-primary"
					disabled={busy || !code.trim()}
					onClick={onRun}
				>
					{runLabel}
				</button>
				{clientProgress &&
					(clientProgress.active || clientProgress.completed > 0) && (
						<span className="text-xs font-medium text-primary">
							Exécuté sur {clientProgress.completed} client
							{clientProgress.completed > 1 ? 's' : ''}
							{clientProgress.active &&
								clientProgress.expected > 1 &&
								` / ${clientProgress.expected}`}
						</span>
					)}
				{busy && !clientProgress?.active && (
					<span className="text-xs text-muted-foreground">
						Executing…
					</span>
				)}
			</div>
			<pre
				className={`executor-output ${outputClass} ${
					output ? '' : 'empty'
				}`}
			>
				{output || 'Output…'}
			</pre>
		</div>
	)
}

export function parsePlayerTarget(value: string): number | undefined {
	const trimmed = value.trim()
	if (!trimmed) return undefined
	const id = Number(trimmed)
	return id > 0 ? id : undefined
}
