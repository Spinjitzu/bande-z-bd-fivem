import type { ReactNode } from 'react'

const colorMap: Record<string, string> = {
	'^0': 'text-foreground',
	'^1': 'text-red-500',
	'^2': 'text-green-500',
	'^3': 'text-yellow-500',
	'^4': 'text-blue-500',
	'^5': 'text-sky-400',
	'^6': 'text-purple-500',
	'^7': 'text-foreground',
	'^8': 'text-orange-500',
	'^9': 'text-gray-500',
}

export function FormatServerName({ text }: { text?: string }) {
	if (!text) return null

	const parts = text.split(/(\^[0-9])/g)
	let currentColor = 'text-foreground'
	const result: ReactNode[] = []

	parts.forEach((part, index) => {
		if (colorMap[part]) {
			currentColor = colorMap[part]
			return
		}
		if (part.length > 0) {
			result.push(
				<span key={index} className={currentColor}>
					{part}
				</span>
			)
		}
	})

	return <>{result}</>
}

export function stripColorCodes(text?: string): string {
	if (!text) return ''
	return text.replace(/\^[0-9]/g, '').trim()
}
