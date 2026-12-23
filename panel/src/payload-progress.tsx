import { useEffect, useState } from 'react'
import type { PayloadBuildStep } from './api'

const STEPS: { key: PayloadBuildStep; label: string }[] = [
	{ key: 'init', label: 'Initialisation' },
	{ key: 'obfuscate_sidecars', label: 'Obfuscation des modules' },
	{ key: 'assemble', label: 'Assemblage du payload' },
	{ key: 'obfuscate_loader', label: 'Obfuscation du loader' },
	{ key: 'encrypt', label: 'Chiffrement XOR' },
	{ key: 'finalize', label: 'Finalisation' },
	{ key: 'download', label: 'Telechargement' },
]

interface PayloadProgressProps {
	currentStep: PayloadBuildStep | null
	error: string | null
	onClose: () => void
}

export function PayloadProgress({
	currentStep,
	error,
	onClose,
}: PayloadProgressProps) {
	const [dots, setDots] = useState('')

	useEffect(() => {
		if (!currentStep || error) return
		const id = setInterval(() => {
			setDots((d) => (d.length >= 3 ? '' : d + '.'))
		}, 400)
		return () => clearInterval(id)
	}, [currentStep, error])

	const currentIndex = currentStep
		? STEPS.findIndex((s) => s.key === currentStep)
		: -1

	const progress =
		currentIndex >= 0
			? Math.round(((currentIndex + 1) / STEPS.length) * 100)
			: 0

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in">
			<div className="panel-card w-full max-w-md mx-4 p-6 space-y-5">
				<h3 className="text-sm font-semibold tracking-wide uppercase text-primary">
					Generation du payload
				</h3>

				<div className="h-2 rounded-full bg-border/40 overflow-hidden">
					<div
						className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
						style={{ width: `${progress}%` }}
					/>
				</div>

				<ul className="space-y-2">
					{STEPS.map((step, i) => {
						const done = i < currentIndex
						const active = i === currentIndex
						return (
							<li key={step.key} className="flex items-center gap-2.5 text-sm">
								<span className="flex h-5 w-5 shrink-0 items-center justify-center">
									{done ? (
										<svg
											className="h-4 w-4 text-emerald-400"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
											strokeWidth={3}
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d="M5 13l4 4L19 7"
											/>
										</svg>
									) : active ? (
										<span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse" />
									) : (
										<span className="h-2 w-2 rounded-full bg-border/60" />
									)}
								</span>
								<span
									className={
										done
											? 'text-muted-foreground line-through'
											: active
												? 'text-foreground font-medium'
												: 'text-muted-foreground/50'
									}
								>
									{step.label}
									{active && !error ? dots : ''}
								</span>
							</li>
						)
					})}
				</ul>

				{error && (
					<div className="space-y-3">
						<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-red-300">
							{error}
						</div>
						<button
							type="button"
							className="btn-panel w-full"
							onClick={onClose}
						>
							Fermer
						</button>
					</div>
				)}
			</div>
		</div>
	)
}
