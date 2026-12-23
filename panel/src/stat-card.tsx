import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

const toneStyles = {
	primary: {
		iconWrap: 'bg-primary/15 ring-primary/25',
		icon: 'text-primary',
		glow: 'from-primary/25',
	},
	info: {
		iconWrap: 'bg-sky-500/15 ring-sky-500/20',
		icon: 'text-sky-400',
		glow: 'from-sky-500/20',
	},
	success: {
		iconWrap: 'bg-emerald-500/15 ring-emerald-500/20',
		icon: 'text-emerald-400',
		glow: 'from-emerald-500/20',
	},
	warning: {
		iconWrap: 'bg-amber-500/15 ring-amber-500/20',
		icon: 'text-amber-400',
		glow: 'from-amber-500/20',
	},
} as const

type Tone = keyof typeof toneStyles

interface StatCardProps {
	title: string
	icon: LucideIcon
	tone?: Tone
	children: ReactNode
}

export function StatCard({
	title,
	icon: Icon,
	tone = 'primary',
	children,
}: StatCardProps) {
	const styles = toneStyles[tone]

	return (
		<div className="panel-stat-card p-4">
			<div
				className={`pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-gradient-to-br to-transparent opacity-70 blur-2xl ${styles.glow}`}
				aria-hidden
			/>
			<div className="relative flex items-center gap-2.5 mb-3">
				<div
					className={`flex h-9 w-9 items-center justify-center rounded-xl ring-1 ${styles.iconWrap}`}
				>
					<Icon className={`h-4 w-4 ${styles.icon}`} />
				</div>
				<span className="text-sm font-medium text-muted-foreground">
					{title}
				</span>
			</div>
			<div className="relative text-2xl font-semibold tracking-tight text-foreground">
				{children}
			</div>
		</div>
	)
}
