import { InstanceStatus, type LogLevel } from '@companion-module/base'
import { API_BASE } from './constants.js'
import { ApiError, apiRequest, statusPath } from './api.js'

// Mirrors BroadcastStatusPayload from the CaptionKit API. The server applies
// its own staleness check, so the top-level `live` flag is authoritative and
// `status` is null whenever the room is offline.
export interface BroadcastStatus {
	live: boolean
	sessionId: string
	accountId: string
	profileId: string | null
	startedAt: number
	lastSeen: number
	options: {
		language: string
		translations: string[]
		interimResults: boolean
		profanityFilter: boolean
		tts?: boolean
	}
}

/** A room's status at one moment: the answer to a GET and every socket message. */
export interface StatusSnapshot {
	live: boolean
	status: BroadcastStatus | null
}

export interface StatusSocketTimings {
	/** How often to send "ping". The API closes a socket silent for a minute. */
	pingMs: number
	/** A socket that hears nothing for this long (not even a pong) is dead. */
	silenceMs: number
	/** A live room sends its status every 30s; without one for this long it is offline. */
	staleMs: number
	/** Reconnect delays double from the first to the last. */
	reconnectMinMs: number
	reconnectMaxMs: number
}

const DEFAULT_TIMINGS: StatusSocketTimings = {
	pingMs: 30_000,
	silenceMs: 75_000,
	staleMs: 75_000,
	reconnectMinMs: 1_000,
	reconnectMaxMs: 30_000,
}

export interface StatusSocketOptions {
	key: string
	room: string
	/** The room's status: on connect, then on every change. */
	onStatus: (snapshot: StatusSnapshot) => void
	/** How the connection to CaptionKit is doing, as Companion shows it. */
	onConnection: (status: InstanceStatus, message?: string) => void
	log: (level: LogLevel, message: string) => void
	/** Where the API is. Tests point this at a local server. */
	apiBase?: string
	timings?: Partial<StatusSocketTimings>
}

/**
 * A room's status, pushed by API v3's status socket
 * (wss://…/v3/rooms/{room}/status).
 *
 * The first message arrives on connect, then one per change and one every
 * 30 seconds while the room is live. The socket is kept open with a "ping"
 * every 30 seconds and reopened, with a growing delay, whenever it drops.
 *
 * When the socket can't be opened at all, the same URL is asked with a plain
 * GET. That says why (a refused key, an unknown room, no network), and if it
 * answers, the status is taken from it: a network that blocks WebSockets
 * still gets the status at each retry.
 */
export class StatusSocket {
	private readonly timings: StatusSocketTimings
	private readonly url: string
	private ws: WebSocket | undefined
	private stopped = true
	// Counts starts and stops, so work left over from an earlier run can tell.
	private run = 0
	// Failed attempts in a row, which sets the delay before the next.
	private attempt = 0
	// Whether Companion has been told the connection is good since it last failed.
	private healthy = false
	private pingTimer: ReturnType<typeof setInterval> | undefined
	private silenceTimer: ReturnType<typeof setTimeout> | undefined
	private staleTimer: ReturnType<typeof setTimeout> | undefined
	private reconnectTimer: ReturnType<typeof setTimeout> | undefined

	constructor(private readonly options: StatusSocketOptions) {
		this.timings = { ...DEFAULT_TIMINGS, ...options.timings }
		const base = (options.apiBase ?? API_BASE).replace(/^http/, 'ws')
		this.url = `${base}${statusPath(options.room)}`
	}

	start(): void {
		this.stop()
		this.stopped = false
		this.run++
		this.attempt = 0
		this.options.onConnection(InstanceStatus.Connecting)
		this.connect()
	}

	stop(): void {
		this.stopped = true
		this.run++
		this.healthy = false
		clearTimeout(this.reconnectTimer)
		clearTimeout(this.staleTimer)
		this.reconnectTimer = undefined
		this.staleTimer = undefined
		this.release()
	}

	private connect(): void {
		// Node's WebSocket takes headers, which keeps the key out of the URL.
		const ws = new WebSocket(this.url, { headers: { Authorization: `Bearer ${this.options.key}` } })
		this.ws = ws
		let opened = false

		ws.addEventListener('open', () => {
			if (ws !== this.ws) return
			opened = true
			this.pingTimer = setInterval(() => {
				if (ws.readyState === WebSocket.OPEN) ws.send('ping')
			}, this.timings.pingMs)
			this.heard(ws, opened)
		})

		ws.addEventListener('message', (event) => {
			if (ws !== this.ws) return
			this.heard(ws, opened)
			if (typeof event.data === 'string') this.receive(event.data)
		})

		// A failed connection reports an error and then a close; either one
		// ends this socket, and dropped() ignores the second.
		const ended = () => this.dropped(ws, opened)
		ws.addEventListener('close', ended)
		ws.addEventListener('error', ended)
	}

	/** Something arrived: the socket is alive for another `silenceMs`. */
	private heard(ws: WebSocket, opened: boolean): void {
		clearTimeout(this.silenceTimer)
		this.silenceTimer = setTimeout(() => {
			this.options.log('debug', 'Status socket went silent; reconnecting')
			this.dropped(ws, opened)
		}, this.timings.silenceMs)
	}

	private receive(data: string): void {
		if (data === 'pong') return

		let message: (Partial<StatusSnapshot> & { v?: unknown; type?: unknown }) | null
		try {
			message = JSON.parse(data)
		} catch {
			return
		}
		if (message?.v !== 1 || message.type !== 'status') return

		this.attempt = 0
		if (!this.healthy) {
			this.healthy = true
			this.options.onConnection(InstanceStatus.Ok)
		}
		this.publish({ live: message.live === true, status: message.status ?? null })
	}

	private publish(snapshot: StatusSnapshot): void {
		// A broadcast that dies without ending never says so: its room just
		// stops sending. So does a connection that is gone for good.
		clearTimeout(this.staleTimer)
		this.staleTimer = undefined
		if (snapshot.live) {
			this.staleTimer = setTimeout(() => {
				this.options.log('warn', 'No status from a live room for a while; showing it as offline')
				this.options.onStatus({ live: false, status: null })
			}, this.timings.staleMs)
		}
		this.options.onStatus(snapshot)
	}

	/** Let go of the current socket and its timers, without reacting to it. */
	private release(): void {
		clearInterval(this.pingTimer)
		clearTimeout(this.silenceTimer)
		this.pingTimer = undefined
		this.silenceTimer = undefined
		const ws = this.ws
		this.ws = undefined
		try {
			ws?.close()
		} catch {
			// Already closed, or never opened.
		}
	}

	private dropped(ws: WebSocket, opened: boolean): void {
		if (ws !== this.ws) return
		this.release()
		if (this.stopped) return

		const delay = this.reconnectDelay()
		this.attempt++

		if (opened) {
			// An open socket that closes is routine (a deploy at CaptionKit, a
			// network blip), and the next one usually opens straight away.
			// Companion is only told if that fails.
			this.options.log('debug', `Status socket closed; reconnecting in ${Math.round(delay / 1000)}s`)
			this.reconnectTimer = setTimeout(() => this.connect(), delay)
			return
		}

		this.healthy = false
		const run = this.run
		void this.explain(run).then(() => {
			if (run !== this.run) return
			this.reconnectTimer = setTimeout(() => this.connect(), delay)
		})
	}

	private reconnectDelay(): number {
		const { reconnectMinMs, reconnectMaxMs } = this.timings
		const delay = Math.min(reconnectMaxMs, reconnectMinMs * 2 ** this.attempt)
		// Spread out, so every Companion doesn't come back in the same instant.
		return delay * (0.8 + Math.random() * 0.4)
	}

	/** The socket wouldn't open. Ask the same URL with a GET to learn why. */
	private async explain(run: number): Promise<void> {
		const { key, room, onConnection, log } = this.options
		try {
			const snapshot = await apiRequest<StatusSnapshot>(
				key,
				{ method: 'GET', path: statusPath(room) },
				this.options.apiBase,
			)
			if (run !== this.run) return
			log('warn', 'Status socket could not be opened, though the API answers; checking again at each retry')
			onConnection(InstanceStatus.UnknownWarning, 'Live status updates unavailable; checking periodically')
			this.publish({ live: snapshot.live === true, status: snapshot.status ?? null })
		} catch (error) {
			if (run !== this.run) return
			if (error instanceof ApiError) {
				log('error', `CaptionKit refused the status request: ${error.message} (${error.code})`)
				if (error.isAuthFailure) {
					onConnection(InstanceStatus.AuthenticationFailure, error.message)
				} else if (error.code === 'room_not_found') {
					onConnection(InstanceStatus.BadConfig, error.message)
				} else {
					onConnection(InstanceStatus.ConnectionFailure, error.message)
				}
			} else {
				log('error', `CaptionKit could not be reached: ${error}`)
				onConnection(InstanceStatus.ConnectionFailure, 'CaptionKit could not be reached')
			}
		}
	}
}
