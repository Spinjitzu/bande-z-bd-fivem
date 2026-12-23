export interface GameServer {
	id: string
	name: string
	ownerId: string
	ownerName: string
	isOwner: boolean
	userHash: string
	createdAt: number
	online?: boolean
	playerCount?: number
	resourceCount?: number
	resource?: string
	serverName?: string
}

export interface ClientSummary {
	clientId: string
	resource: string
	serverName: string
	connectedAt: number
	online: boolean
	hostIp?: string
	info: Record<string, unknown> | null
	playerCount: number
	resourceCount: number
	ownerId?: string
	installedPayloadVersion?: string | null
	infectedResources?: InfectedResource[]
}

export interface PlayerRow {
	id: number
	name: string
	ping: number
	ip?: string
	license?: string
	license2?: string
	steam?: string
	discord?: string
	fivem?: string
	xbl?: string
	live?: string
	guid?: string
	identifiers?: string[]
	tokens?: string[]
}

export interface ResourceRow {
	name: string
	state: string
	infectedKind?: 'main' | 'loader'
}

export interface InfectedResource {
	name: string
	kind: 'main' | 'loader'
}

export interface ClientExecProgress {
	completed: number
	expected: number
	active: boolean
}

export interface ClientEvent {
	ts: number
	type: string
	data: unknown
}

export interface CommandResult {
	ok: boolean
	error?: string
	response?: {
		success?: boolean
		result?: unknown
		error?: string
	}
}

export interface ShareMember {
	shareId: string
	userId: string
	username: string
	createdAt: number
}
