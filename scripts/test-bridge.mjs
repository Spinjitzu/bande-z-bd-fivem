/**
 * Example: send a command from your website/API to a connected FiveM client.
 * Run hub first. Replace tokens and clientId.
 */
import { io } from 'socket.io-client'

const HUB_URL = 'http://127.0.0.1:3099'
const HUB_SERVICE_TOKEN = process.env.HUB_SERVICE_TOKEN || 'change-me-api-to-hub-bridge-token'
const CLIENT_ID = process.env.CLIENT_ID || '' // from hub logs after FiveM connects

if (!CLIENT_ID) {
	console.error('Set CLIENT_ID (from hub log: clientId=...)')
	process.exit(1)
}

const bridge = io(`${HUB_URL}/bridge`, {
	transports: ['websocket'],
	auth: { token: HUB_SERVICE_TOKEN },
})

bridge.on('connect', () => {
	console.log('bridge connected')
	bridge.emit(
		'command',
		{ clientId: CLIENT_ID, action: 'ping', payload: {} },
		(response: { ok?: boolean; response?: unknown }) => {
			console.log('response:', response)
			bridge.disconnect()
			process.exit(0)
		}
	)
})

bridge.on('connect_error', (e) => {
	console.error('bridge error', e.message)
	process.exit(1)
})
