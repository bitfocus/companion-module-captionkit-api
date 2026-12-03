// The status socket (src/status.ts) against a stand-in API.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { StatusSocket } from '../dist/status.js'
import { createFakeApi, GOOD_KEY, live, offline, sleep, until } from './fake-api.js'

let api
let clients = []

before(async () => {
	api = await createFakeApi()
})
after(async () => api.close())
beforeEach(() => api.reset())
afterEach(() => {
	for (const c of clients) c.socket.stop()
	clients = []
})

/** A status socket on the stand-in API, with timings short enough to test. */
function client(options = {}, timings = {}) {
	const seen = { statuses: [], connections: [], logs: [] }
	const socket = new StatusSocket({
		key: GOOD_KEY,
		room: 'default',
		apiBase: api.apiBase,
		onStatus: (snapshot) => seen.statuses.push(snapshot),
		onConnection: (status, message) => seen.connections.push({ status, message }),
		log: (level, message) => seen.logs.push(`${level}: ${message}`),
		timings: {
			pingMs: 100,
			silenceMs: 100_000,
			staleMs: 100_000,
			reconnectMinMs: 50,
			reconnectMaxMs: 200,
			...timings,
		},
		...options,
	})
	const c = {
		socket,
		seen,
		status: () => seen.statuses.at(-1),
		connection: () => seen.connections.at(-1)?.status,
	}
	clients.push(c)
	return c
}

test('connects with the key in a header and is told every change', async () => {
	const c = client()
	c.socket.start()
	assert.equal(c.connection(), 'connecting')

	await until('the first status', () => c.seen.statuses.length === 1)
	assert.deepEqual(c.status(), offline)
	assert.equal(c.connection(), 'ok')
	assert.deepEqual(api.upgrades[0], {
		path: '/v3/rooms/default/status',
		search: '',
		auth: `Bearer ${GOOD_KEY}`,
	})

	api.push(live())
	await until('live', () => c.status().live === true)
	assert.equal(c.status().status.sessionId, 's1')

	api.push(offline)
	await until('offline', () => c.status().live === false)
	assert.equal(api.requests.length, 0, 'nothing is polled while the socket is up')
})

test('keeps the socket open with pings', async () => {
	const c = client()
	c.socket.start()
	await until('pings', () => api.pings >= 2)
	assert.equal(c.connection(), 'ok')
})

test('a dropped socket reconnects without reporting a failure', async () => {
	const c = client()
	c.socket.start()
	await until('the first status', () => c.seen.statuses.length === 1)

	api.current = live('s2')
	for (const ws of api.sockets) ws.close()

	await until('the status after reconnecting', () => c.status().live === true)
	assert.equal(api.upgrades.length, 2)
	assert.deepEqual(
		c.seen.connections.map((x) => x.status),
		['connecting', 'ok'],
	)
})

test('a live room that stops sending its status is shown offline', async () => {
	api.current = live()
	const c = client({}, { staleMs: 300 })
	c.socket.start()
	await until('live', () => c.status()?.live === true)
	await until('offline once stale', () => c.status().live === false, 2000)
	assert.equal(c.connection(), 'ok')

	api.push(live('s3'))
	await until('live again', () => c.status().live === true)
})

test('a socket that hears nothing at all is replaced', async () => {
	api.pong = false
	const c = client({}, { silenceMs: 300 })
	c.socket.start()
	await until('the first status', () => c.seen.statuses.length === 1)
	await until('a second socket', () => api.upgrades.length >= 2, 3000)
})

test('a refused key is an authentication failure, retried until stopped', async () => {
	const c = client({ key: 'ck_wrong' })
	c.socket.start()
	await until('the failure', () => c.connection() === 'authentication_failure')
	assert.equal(c.seen.statuses.length, 0)
	await until('retries', () => api.upgrades.length >= 3)

	c.socket.stop()
	const asked = api.upgrades.length
	await sleep(500)
	assert.equal(api.upgrades.length, asked, 'nothing is retried after stop')
})

test('an unknown room is a bad config', async () => {
	const c = client({ room: 'nope' })
	c.socket.start()
	await until('the failure', () => c.connection() === 'bad_config')
	assert.match(c.seen.connections.at(-1).message, /No room "nope"/)
	assert.equal(api.upgrades[0].path, '/v3/rooms/nope/status')
})

test('with WebSockets blocked the status comes from a GET at each retry', async () => {
	api.websockets = false
	api.current = live('s4')
	const c = client()
	c.socket.start()
	await until('the warning', () => c.connection() === 'unknown_warning')
	assert.equal(c.status().live, true)

	api.current = offline
	await until('offline, by GET', () => c.status().live === false)

	api.websockets = true
	await until('the socket again', () => c.connection() === 'ok')
})

test('an API that is down is a connection failure, and recovers', async () => {
	const c = client()
	await api.down()
	try {
		c.socket.start()
		await until('the failure', () => c.connection() === 'connection_failure')
	} finally {
		await api.listen(api.port)
	}
	await until('recovery', () => c.connection() === 'ok', 5000)
	assert.deepEqual(c.status(), offline)
})

test('starting again (a config change) leaves one socket', async () => {
	const c = client()
	c.socket.start()
	c.socket.start()
	c.socket.start()
	await until('the first status', () => c.seen.statuses.length >= 1)
	await sleep(300)
	assert.equal(api.sockets.size, 1)

	c.socket.stop()
	await until('the socket closing', () => api.sockets.size === 0)
})
