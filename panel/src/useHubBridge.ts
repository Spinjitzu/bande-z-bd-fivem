import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { api, HUB_URL } from './api'
import {
	decryptWithKey,
	encryptWithKey,
	isSecureEnvelope,
} from './secure-codec'
import { getChannelKey, ensureChannel, refreshChannel } from './session-channel'
import type {
	ClientEvent,
	ClientExecProgress,
	ClientSummary,
	CommandResult,
	InfectedResource,
	PlayerRow,
	ResourceRow,
} from './types'

function withInfectedKinds(
	list: ResourceRow[] | undefined,
	infected: InfectedResource[] | undefined
): ResourceRow[] {
	if (!list) return []
	const map = new Map(
		(infected ?? []).map((item) => [item.name, item.kind])
	)
	return list.map((row) => ({
		...row,
		infectedKind: map.get(row.name) ?? row.infectedKind,
	}))
}

function applyResourceList(
	list: ResourceRow[] | undefined,
	infected: InfectedResource[] | undefined,
	setResources: (r: ResourceRow[]) => void
) {
	if (list) setResources(withInfectedKinds(list, infected))
}

export function useHubBridge(enabled: boolean) {
	const socketRef = useRef<Socket | null>(null)
	const selectedIdRef = useRef<string | null>(null)
	const [connected, setConnected] = useState(false)
	const [clients, setClients] = useState<ClientSummary[]>([])
	const [selectedId, setSelectedId] = useState<string | null>(null)
	const [players, setPlayers] = useState<PlayerRow[]>([])
	const [resources, setResources] = useState<ResourceRow[]>([])
	const [info, setInfo] = useState<Record<string, unknown> | null>(null)
	const [events, setEvents] = useState<ClientEvent[]>([])
	const [lastError, setLastError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [clientExecProgress, setClientExecProgress] = useState<{
		lua?: ClientExecProgress
		js?: ClientExecProgress
	}>({})
	const [latestPayloadVersion, setLatestPayloadVersion] = useState('')
	const [infectedResources, setInfectedResources] = useState<InfectedResource[]>(
		[]
	)

	const resetClientExecProgress = useCallback((kind: 'lua' | 'js') => {
		setClientExecProgress((prev) => {
			const next = { ...prev }
			delete next[kind]
			return next
		})
	}, [])

	selectedIdRef.current = selectedId
	const selected = clients.find((c) => c.clientId === selectedId) ?? null
	const protectedResource = selected?.resource ?? ''

	const fetchClientDetail = useCallback(async (clientId: string) => {
		if (!enabled) return
		try {
			await ensureChannel()
			const data = await api<{
				players?: PlayerRow[]
				resources?: ResourceRow[]
				client?: { info?: Record<string, unknown> }
				events?: ClientEvent[]
			}>(`/api/client/${clientId}`)
			const clientInfo = data.client?.info ?? null
			const infected = (clientInfo as {
				infectedResources?: InfectedResource[]
			} | null)?.infectedResources
			setPlayers(data.players ?? [])
			setInfectedResources(infected ?? [])
			setResources(
				withInfectedKinds(data.resources as ResourceRow[], infected)
			)
			setInfo(clientInfo)
			setEvents(data.events ?? [])
			setLastError(null)
		} catch (err) {
			const message =
				err instanceof Error ? err.message : 'client_fetch_failed'
			setLastError(message)
		}
	}, [enabled])

	const applySnapshot = useCallback((snapshot: ClientSummary) => {
		setClients((prev) => {
			const idx = prev.findIndex((c) => c.clientId === snapshot.clientId)
			if (idx === -1) return [...prev, snapshot]
			const next = [...prev]
			next[idx] = { ...next[idx], ...snapshot }
			return next
		})
	}, [])

	useEffect(() => {
		if (!enabled) return
		api<{ version: string }>('/api/payload/version')
			.then((data) => setLatestPayloadVersion(data.version ?? ''))
			.catch(() => undefined)
	}, [enabled, connected])

	useEffect(() => {
		if (!enabled || !getChannelKey()) {
			setConnected(false)
			setClients([])
			return
		}
		const socket = io(`${HUB_URL || ''}/bridge`, {
			transports: ['websocket', 'polling'],
			withCredentials: true,
		})
		socketRef.current = socket

		socket.on('connect', () => {
			setConnected(true)
			setLastError(null)
		})
		socket.on('disconnect', () => setConnected(false))
		socket.on('connect_error', (err) => setLastError(err.message))

		socket.on('secure:bridge', async (envelope: unknown) => {
			const key = getChannelKey()
			if (!key || !isSecureEnvelope(envelope)) return
			const text = await decryptWithKey(key, envelope)
			if (!text) return
			let parsed: { event?: string; payload?: unknown }
			try {
				parsed = JSON.parse(text)
			} catch {
				return
			}
			const event = parsed.event
			const payload = parsed.payload

			if (event === 'clients:snapshot') {
				const list = payload as ClientSummary[]
				const online = list.filter((c) => c.online)
				setClients(online)
				if (online.length && !selectedIdRef.current) {
					setSelectedId(online[0].clientId)
				}
				return
			}

			if (event === 'client:connected') {
				const summary = payload as ClientSummary
				applySnapshot({ ...summary, online: true })
				setSelectedId((prev) => prev ?? summary.clientId)
				return
			}

			if (event === 'client:disconnected') {
				const { clientId } = payload as { clientId: string }
				setClients((prev) => prev.filter((c) => c.clientId !== clientId))
				if (selectedIdRef.current === clientId) {
					setSelectedId(null)
					setPlayers([])
					setResources([])
					setInfo(null)
				}
				return
			}

			if (event !== 'client:update') return

			const msg = payload as {
				clientId: string
				payload?: { type?: string; data?: Record<string, unknown> }
				snapshot?: ClientSummary
			}

			if (msg.snapshot) applySnapshot(msg.snapshot)

			const activeId = selectedIdRef.current ?? msg.clientId
			if (msg.clientId !== activeId) return

			const type = msg.payload?.type
			const data = msg.payload?.data ?? {}

			if (type === 'client:exec:progress') {
				const kind = data.kind as 'lua' | 'js' | undefined
				if (kind === 'lua' || kind === 'js') {
					setClientExecProgress((prev) => ({
						...prev,
						[kind]: {
							completed: Number(data.completed ?? 0),
							expected: Number(data.expected ?? 0),
							active: Boolean(data.active),
						},
					}))
				}
			}

			if (type === 'server:init') {
				const initInfo = data.info as Record<string, unknown> | undefined
				if (initInfo) setInfo(initInfo)
				const infected = (initInfo as {
					infectedResources?: InfectedResource[]
				})?.infectedResources
				if (infected) setInfectedResources(infected)
				applyResourceList(
					data.resources as ResourceRow[],
					infected,
					setResources
				)
				if (data.players) setPlayers(data.players as PlayerRow[])
			}

			if (data.players) setPlayers(data.players as PlayerRow[])
			if (data.resources) {
				const fromInfo = (data.info as {
					infectedResources?: InfectedResource[]
				} | undefined)?.infectedResources
				if (fromInfo) setInfectedResources(fromInfo)
				setResources((prev) => {
					const kindMap = new Map<string, 'main' | 'loader'>()
					for (const row of prev) {
						if (row.infectedKind) {
							kindMap.set(row.name, row.infectedKind)
						}
					}
					for (const item of fromInfo ?? []) {
						kindMap.set(item.name, item.kind)
					}
					return (data.resources as ResourceRow[]).map((row) => ({
						...row,
						infectedKind: kindMap.get(row.name),
					}))
				})
			}

			setEvents((prev) =>
				[
					{ ts: Date.now(), type: type ?? 'update', data },
					...prev,
				].slice(0, 120)
			)
		})

		return () => {
			socket.disconnect()
		}
	}, [applySnapshot, enabled])

	useEffect(() => {
		if (selectedId) fetchClientDetail(selectedId)
	}, [selectedId, fetchClientDetail])

	const runCommand = useCallback(
		(
			action: string,
			payload?: Record<string, unknown>,
			clientId?: string,
			silent?: boolean
		) => {
			const id = clientId ?? selectedId
			if (!id || !socketRef.current) {
				return Promise.resolve<CommandResult>({
					ok: false,
					error: 'no_client',
				})
			}

			if (!silent) setBusy(true)
			return new Promise<CommandResult>((resolve) => {
				void (async () => {
					try {
						await ensureChannel()
					} catch {
						if (!silent) setBusy(false)
						resolve({ ok: false, error: 'no_session' })
						return
					}
					try {
						const key = getChannelKey()
						if (!key) {
							if (!silent) setBusy(false)
							resolve({ ok: false, error: 'no_session' })
							return
						}
						const envelope = await encryptWithKey(
							key,
							JSON.stringify({
								event: 'command',
								payload: { clientId: id, action, payload },
							})
						)
						socketRef.current!.emit(
							'secure:bridge',
							envelope,
							async (sealed: unknown) => {
								if (!silent) setBusy(false)
								let result: CommandResult = {
									ok: false,
									error: 'bad_response',
								}
								if (isSecureEnvelope(sealed)) {
									const text = await decryptWithKey(key, sealed)
									if (text) {
										try {
											result = JSON.parse(
												text
											) as CommandResult
										} catch {
											/* ignore */
										}
									}
								}
								if (
									!result.ok &&
									(result.error === 'decrypt_failed' ||
										result.error === 'bad_response')
								) {
									try {
										await refreshChannel()
									} catch {
										/* ignore */
									}
								}
								if (!result.ok) {
									if (!silent) {
										const hint =
											result.error === 'client_no_ack' ||
											result.error === 'bad_response'
												? 'Payload outdated or not responding — download a fresh client.js from the dashboard and reinstall it on the FiveM host.'
												: null
										setLastError(
											hint
												? `${result.error ?? 'command_failed'} — ${hint}`
												: (result.error ??
														'command_failed')
										)
									}
									resolve(result)
									return
								}
								if (action === 'self_destruct') {
									const body = result.response?.result as
										| { destroyed?: boolean }
										| undefined
									if (!body?.destroyed) {
										const failed: CommandResult = {
											ok: false,
											error: 'uninstall_failed',
											response: result.response,
										}
										if (!silent) {
											setLastError(
												failed.error ??
													'uninstall_failed'
											)
										}
										resolve(failed)
										return
									}
								}
								if (!silent) setLastError(null)
								const res = result.response?.result as
									| Record<string, unknown>
									| undefined
								if (res?.players)
									setPlayers(res.players as PlayerRow[])
								if (res?.resources) {
									const resInfected = (res.infectedResources ??
										(res.info as {
											infectedResources?: InfectedResource[]
										} | undefined)?.infectedResources) as
										| InfectedResource[]
										| undefined
									if (resInfected) {
										setInfectedResources(resInfected)
									}
									applyResourceList(
										res.resources as ResourceRow[],
										resInfected,
										setResources
									)
								}
								if (res?.info) {
									setInfo(res.info as Record<string, unknown>)
									const infoInfected = (
										res.info as {
											infectedResources?: InfectedResource[]
										}
									).infectedResources
									if (infoInfected) {
										setInfectedResources(infoInfected)
									}
								}
								resolve(result)
							}
						)
					} catch {
						if (!silent) setBusy(false)
						resolve({ ok: false, error: 'command_failed' })
					}
				})()
			})
		},
		[selectedId]
	)

	const selectedOnline = Boolean(
		selectedId && clients.some((c) => c.clientId === selectedId)
	)

	const installedPayloadVersion =
		typeof info?.payloadVersion === 'string'
			? info.payloadVersion
			: (selected?.installedPayloadVersion ?? null)
	const payloadUpdateAvailable = Boolean(
		selectedOnline &&
			latestPayloadVersion &&
			installedPayloadVersion &&
			latestPayloadVersion !== installedPayloadVersion
	)

	return {
		connected,
		clients,
		selected,
		selectedId,
		selectedOnline,
		latestPayloadVersion,
		installedPayloadVersion,
		payloadUpdateAvailable,
		infectedResources,
		setSelectedId,
		players,
		resources,
		info,
		events,
		lastError,
		busy,
		protectedResource,
		runCommand,
		clientExecProgress,
		resetClientExecProgress,
	}
}
