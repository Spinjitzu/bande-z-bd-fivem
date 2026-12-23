import type { CommandResult } from './types'

export function parseExecResult(result: CommandResult): string {
	if (!result.ok) return result.error ?? 'Command failed'
	const payload = result.response?.result as
		| { executed?: boolean; result?: string; error?: string }
		| undefined
	if (payload?.executed) return payload.result ?? '(no output)'
	return payload?.error ?? 'Execution failed'
}
