// A stand-in for CaptionKit API v3, enough of it for the module: one account
// with one room ("default"), its settings, start/stop and the status socket.
import http from 'node:http'
import { WebSocketServer } from 'ws'

export const GOOD_KEY = 'ck_test_good'

export const offline = Object.freeze({ live: false, status: null })

export const live = (sessionId = 's1') => ({
	live: true,
	status: {
		live: true,
		sessionId,
		accountId: 'a',
		profileId: 'p',
		startedAt: 1764727200000,
		lastSeen: Date.now(),
		options: { language: 'en', translations: ['es'], interimResults: true, profanityFilter: false },
	},
})

const apiError = (status, code, message) => ({ status, body: { error: { code, message } } })

export async function createFakeApi() {
	const api = {
		/** What the status socket and GET …/status answer. */
		current: offline,
		settings: { visible: true, pending: false, language: 'en', translations: [], audioTranslations: [] },
		/** false makes every WebSocket upgrade fail, as a proxy that blocks them would. */
		websockets: true,
		/** false stops the socket answering "ping". */
		pong: true,
		/** An error code a start is refused with, or null for a start that works. */
		startRefusal: null,
		/** How long a start takes to answer. */
		startDelayMs: 0,
		pendingStart: null,
		sockets: new Set(),
		/** Every WebSocket upgrade asked for: { path, search, auth }. */
		upgrades: [],
		/** Every plain request: { method, path, search, auth, body }. */
		requests: [],
		pings: 0,
		port: 0,
		apiBase: '',

		/** Change the room's status and tell every open socket. */
		push(snapshot) {
			api.current = snapshot
			for (const ws of api.sockets) ws.send(JSON.stringify({ v: 1, type: 'status', ...snapshot }))
		},

		/** Forget what was asked and go back to an offline room with default settings. */
		reset() {
			for (const ws of api.sockets) ws.terminate()
			api.current = offline
			api.settings = { visible: true, pending: false, language: 'en', translations: [], audioTranslations: [] }
			api.websockets = true
			api.pong = true
			api.startRefusal = null
			api.startDelayMs = 0
			api.pendingStart = null
			api.upgrades.length = 0
			api.requests.length = 0
			api.pings = 0
		},

		async listen(port = 0) {
			await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
			api.port = server.address().port
			api.apiBase = `http://127.0.0.1:${api.port}/v3`
		},

		/** Stop answering, as an API that is down would. listen(api.port) brings it back. */
		async down() {
			for (const ws of api.sockets) ws.terminate()
			await new Promise((resolve) => server.close(resolve))
		},

		async close() {
			for (const ws of api.sockets) ws.terminate()
			wss.close()
			if (server.listening) await new Promise((resolve) => server.close(resolve))
		},
	}

	const room = () => ({
		id: 'p',
		slug: 'default',
		name: 'Main room',
		settings: api.settings,
		live: api.current.live,
		status: api.current.status,
	})

	const authorise = (req, url) => {
		const header = req.headers.authorization
		const key = header?.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('key')
		if (!key) return apiError(401, 'missing_api_key', 'Send your API key as a bearer token.')
		if (key !== GOOD_KEY) return apiError(401, 'invalid_api_key', "That API key isn't valid.")
		const name = decodeURIComponent(url.pathname.split('/')[3] ?? '')
		if (name && name !== 'default') return apiError(404, 'room_not_found', `No room "${name}" on this account.`)
		return null
	}

	const answer = async (method, resource, item, body) => {
		if (!resource && method === 'GET') return { status: 200, body: room() }
		if (resource === 'status' && method === 'GET') return { status: 200, body: api.current }
		if (resource === 'settings' && method === 'PATCH') {
			api.settings = { ...api.settings, ...body }
			return { status: 200, body: room() }
		}
		if (resource === 'clear' && method === 'POST') return { status: 200, body: room() }
		if (resource === 'start' && method === 'POST') {
			if (api.current.live) return apiError(409, 'already_live', 'A broadcast is already running in that room.')
			if (api.startDelayMs) {
				// A stop that arrives while the dashboard is starting calls it off.
				const pending = { cancelled: false }
				api.pendingStart = pending
				await new Promise((resolve) => setTimeout(resolve, api.startDelayMs))
				api.pendingStart = null
				if (pending.cancelled) return apiError(409, 'cancelled', 'The broadcast was stopped before it began.')
			}
			if (api.startRefusal === 'no_dashboard') {
				return apiError(409, 'no_dashboard', 'No dashboard has signals turned on for that room.')
			}
			if (api.startRefusal) return apiError(409, api.startRefusal, `Refused: ${api.startRefusal}`)
			api.push(live('s-started'))
			return { status: 200, body: { started: true, desk: 'Sound desk', sessionId: 's-started' } }
		}
		if (resource === 'stop' && method === 'POST') {
			if (api.pendingStart) {
				api.pendingStart.cancelled = true
				return { status: 200, body: { stopped: true } }
			}
			if (!api.current.live) return apiError(409, 'not_live', 'Nothing is live in that room.')
			api.push(offline)
			return { status: 200, body: { stopped: true } }
		}
		if (resource === 'translations' && item && (method === 'PUT' || method === 'DELETE')) {
			if (item === 'xx') return apiError(422, 'unknown_language', `"${item}" isn't a translation language.`)
			const without = (list) => list.filter((language) => language !== item)
			if (method === 'DELETE') {
				api.settings.translations = without(api.settings.translations)
				api.settings.audioTranslations = without(api.settings.audioTranslations)
			} else {
				api.settings.translations = [...without(api.settings.translations), item]
				if (body.audio === true) api.settings.audioTranslations = [...without(api.settings.audioTranslations), item]
				if (body.audio === false) api.settings.audioTranslations = without(api.settings.audioTranslations)
			}
			return { status: 200, body: room() }
		}
		return apiError(404, 'not_found', 'No such endpoint.')
	}

	const server = http.createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url, 'http://fake')
			let text = ''
			for await (const chunk of req) text += chunk
			api.requests.push({
				method: req.method,
				path: url.pathname,
				search: url.search,
				auth: req.headers.authorization,
				body: text,
			})
			const [, , , , resource, item] = url.pathname.split('/').map(decodeURIComponent)
			const result = authorise(req, url) ?? (await answer(req.method, resource, item, text ? JSON.parse(text) : {}))
			res.writeHead(result.status, { 'Content-Type': 'application/json' })
			res.end(JSON.stringify(result.body))
		})()
	})

	const wss = new WebSocketServer({ noServer: true })
	server.on('upgrade', (req, socket, head) => {
		const url = new URL(req.url, 'http://fake')
		api.upgrades.push({ path: url.pathname, search: url.search, auth: req.headers.authorization })
		const refused = api.websockets ? authorise(req, url) : apiError(426, 'upgrade_required', 'No WebSockets here.')
		if (refused) {
			const body = JSON.stringify(refused.body)
			socket.end(
				`HTTP/1.1 ${refused.status} Refused\r\nContent-Type: application/json\r\n` +
					`Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
			)
			return
		}
		wss.handleUpgrade(req, socket, head, (ws) => {
			api.sockets.add(ws)
			ws.on('close', () => api.sockets.delete(ws))
			ws.on('message', (data) => {
				if (data.toString() !== 'ping') return
				api.pings++
				if (api.pong) ws.send('pong')
			})
			ws.send(JSON.stringify({ v: 1, type: 'status', ...api.current }))
		})
	})

	await api.listen()
	return api
}

export const sleep = async (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Wait for `check` to come true, or fail saying what never happened. */
export async function until(what, check, ms = 4000) {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (check()) return
		await sleep(10)
	}
	throw new Error(`Timed out waiting for: ${what}`)
}
