// The room socket (src/room.ts) against a stand-in API.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { RoomSocket } from '../dist/room.js'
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

/** A room socket on the stand-in API, with timings short enough to test. */
function client(options = {}, timings = {}) {
	const seen = { rooms: [], connections: [], logs: [] }
	const socket = new RoomSocket({
		key: GOOD_KEY,
		room: 'default',
		apiBase: api.apiBase,
		onRoom: (room) => seen.rooms.push(room),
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
		room: () => seen.rooms.at(-1),
		connection: () => seen.connections.at(-1)?.status,
	}
	clients.push(c)
	return c
}

test('connects with the key in a header and is told every change', async () => {
	const c = client()
	c.socket.start()
	assert.equal(c.connection(), 'connecting')

	await until('the room', () => c.seen.rooms.length === 1)
	assert.deepEqual(c.room(), {
		id: 'p',
		slug: 'default',
		name: 'Main room',
		settings: { visible: true, pending: false, language: 'en', translations: [], audioTranslations: [] },
		...offline,
	})
	assert.equal(c.connection(), 'ok')
	assert.deepEqual(api.upgrades[0], {
		path: '/v3/rooms/default',
		search: '',
		auth: `Bearer ${GOOD_KEY}`,
	})

	api.push(live())
	await until('live', () => c.room().live === true)
	assert.equal(c.room().status.sessionId, 's1')

	api.push(offline)
	await until('offline', () => c.room().live === false)
	assert.equal(c.room().status, null)
	assert.equal(api.requests.length, 0, 'nothing is polled while the socket is up')
})

test("is told when the room's settings or name change, whoever changed them", async () => {
	const c = client()
	c.socket.start()
	await until('the room', () => c.seen.rooms.length === 1)

	api.change({ visible: false })
	await until('hidden', () => c.room().settings.visible === false)

	api.change({ pending: true, language: 'fr', translations: ['es', 'de'] })
	await until('the language', () => c.room().settings.language === 'fr')
	assert.equal(c.room().settings.pending, true)
	assert.deepEqual(c.room().settings.translations, ['es', 'de'])
	assert.equal(c.room().settings.visible, false, 'each message is the whole room')

	api.rename('Chapel')
	await until('the name', () => c.room().name === 'Chapel')
	assert.equal(api.requests.length, 0)
})

test('a room that is deleted has its socket closed and becomes a bad config', async () => {
	const c = client()
	c.socket.start()
	await until('the room', () => c.seen.rooms.length === 1)

	api.remove()
	await until('the failure', () => c.connection() === 'bad_config')
	assert.match(c.seen.connections.at(-1).message, /No room "default"/)

	// Made again (or the slug given to another room), it is picked back up.
	api.removed = false
	await until('the room again', () => c.connection() === 'ok')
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
	await until('the room', () => c.seen.rooms.length === 1)

	api.current = live('s2')
	api.settings.visible = false
	for (const ws of api.sockets) ws.close()

	await until('the room after reconnecting', () => c.room().live === true)
	assert.equal(c.room().settings.visible, false, 'what changed while it was away is caught up on')
	assert.equal(api.upgrades.length, 2)
	assert.deepEqual(
		c.seen.connections.map((x) => x.status),
		['connecting', 'ok'],
	)
})

test('a live room that stops being sent is shown offline, settings kept', async () => {
	api.current = live()
	api.settings.pending = true
	const c = client({}, { staleMs: 300 })
	c.socket.start()
	await until('live', () => c.room()?.live === true)
	await until('offline once stale', () => c.room().live === false, 2000)
	assert.equal(c.room().status, null)
	assert.equal(c.room().settings.pending, true)
	assert.equal(c.room().name, 'Main room')
	assert.equal(c.connection(), 'ok')

	api.push(live('s3'))
	await until('live again', () => c.room().live === true)
})

test('a socket that hears nothing at all is replaced', async () => {
	api.pong = false
	const c = client({}, { silenceMs: 300 })
	c.socket.start()
	await until('the room', () => c.seen.rooms.length === 1)
	await until('a second socket', () => api.upgrades.length >= 2, 3000)
})

test('a refused key is an authentication failure, retried until stopped', async () => {
	const c = client({ key: 'ck_wrong' })
	c.socket.start()
	await until('the failure', () => c.connection() === 'authentication_failure')
	assert.equal(c.seen.rooms.length, 0)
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
	assert.equal(api.upgrades[0].path, '/v3/rooms/nope')
})

test('with WebSockets blocked the room comes from a GET at each retry', async () => {
	api.websockets = false
	api.current = live('s4')
	const c = client()
	c.socket.start()
	await until('the warning', () => c.connection() === 'unknown_warning')
	assert.equal(c.room().live, true)
	assert.equal(c.room().settings.visible, true)

	api.current = offline
	api.settings.visible = false
	await until('offline, by GET', () => c.room().live === false)
	assert.equal(c.room().settings.visible, false)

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
	assert.equal(c.room().live, false)
})

test('starting again (a config change) leaves one socket', async () => {
	const c = client()
	c.socket.start()
	c.socket.start()
	c.socket.start()
	await until('the room', () => c.seen.rooms.length >= 1)
	await sleep(300)
	assert.equal(api.sockets.size, 1)

	c.socket.stop()
	await until('the socket closing', () => api.sockets.size === 0)
})
