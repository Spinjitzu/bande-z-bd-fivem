import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

export interface ConfirmOptions {
	title?: string
	message: string
	confirmLabel?: string
	cancelLabel?: string
	variant?: 'danger' | 'default'
}

interface ConfirmDialogProps extends ConfirmOptions {
	open: boolean
	onConfirm: () => void
	onCancel: () => void
}

export function ConfirmDialog({
	open,
	title,
	message,
	confirmLabel = 'Continue',
	cancelLabel = 'Cancel',
	variant = 'default',
	onConfirm,
	onCancel,
}: ConfirmDialogProps) {
	useEffect(() => {
		if (!open) return
		const previousOverflow = document.body.style.overflow
		document.body.style.overflow = 'hidden'
		return () => {
			document.body.style.overflow = previousOverflow
		}
	}, [open])

	useEffect(() => {
		if (!open) return
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') onCancel()
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [open, onCancel])

	if (!open) return null

	const isDanger = variant === 'danger'

	return (
		<div
			className="panel-modal-root"
			role="presentation"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onCancel()
			}}
		>
			<div
				className="panel-modal-card"
				role="alertdialog"
				aria-modal="true"
				aria-labelledby="panel-confirm-title"
				aria-describedby="panel-confirm-message"
			>
				<div className="flex items-start gap-3">
					<div
						className={`panel-modal-icon ${
							isDanger ? 'panel-modal-icon-danger' : ''
						}`}
					>
						<AlertTriangle className="h-5 w-5" />
					</div>
					<div className="min-w-0 flex-1">
						<h2
							id="panel-confirm-title"
							className="text-base font-semibold tracking-tight"
						>
							{title ?? (isDanger ? 'Confirm action' : 'Confirm')}
						</h2>
						<p
							id="panel-confirm-message"
							className="mt-2 text-sm leading-relaxed text-muted-foreground"
						>
							{message}
						</p>
					</div>
				</div>
				<div className="mt-6 flex flex-wrap justify-end gap-2">
					<button
						type="button"
						className="btn-panel"
						onClick={onCancel}
					>
						{cancelLabel}
					</button>
					<button
						type="button"
						className={`btn-panel ${
							isDanger ? 'btn-panel-danger' : 'btn-panel-primary'
						}`}
						onClick={onConfirm}
					>
						{confirmLabel}
					</button>
				</div>
			</div>
		</div>
	)
}

export function useConfirmDialog() {
	const [pending, setPending] = useState<{
		options: ConfirmOptions
		resolve: (value: boolean) => void
	} | null>(null)

	const ask = (options: ConfirmOptions) =>
		new Promise<boolean>((resolve) => {
			setPending({ options, resolve })
		})

	const close = (value: boolean) => {
		pending?.resolve(value)
		setPending(null)
	}

	const dialog = pending ? (
		<ConfirmDialog
			open
			{...pending.options}
			onConfirm={() => close(true)}
			onCancel={() => close(false)}
		/>
	) : null

	return { ask, dialog }
}
