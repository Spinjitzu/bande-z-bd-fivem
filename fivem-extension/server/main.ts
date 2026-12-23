import { logFatal, logError, flushLogs } from '../shared/logger'
import { initializeSyncCoordinator } from './sync-coordinator'

process.on('uncaughtException', (err) => {
	logFatal(`uncaughtException: ${err.message}`, 'process')
	flushLogs()
})

process.on('unhandledRejection', (reason) => {
	const msg = reason instanceof Error ? reason.message : String(reason)
	logError(`unhandledRejection: ${msg}`, 'process', reason)
})

initializeSyncCoordinator()
