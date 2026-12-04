// The module's actions and feedbacks (src/actions.ts, src/feedbacks.ts)
// against a stand-in API, with a stand-in for the module instance: importing
// the real one (dist/main.js) would start a Companion module.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { UpdateActions } from '../dist/actions.js'
import { UpdateFeedbacks } from '../dist/feedbacks.js'
import { variableValues } from '../dist/variables.js'
import { UpgradeScripts } from '../dist/upgrades.js'
import { FAILURE_SHOW_MS, SIMPLE_SIGNALS } from '../dist/constants.js'
import { getLanguagesFromAPI } from '../dist/languages.js'
import { createFakeApi, GOOD_KEY, live, until } from './fake-api.js'

let api
let self

before(async () => {
	api = await createFakeApi()
})
after(async () => api.close())
beforeEach(() => {
	api.reset()
	self = instance()
})

/** What the actions and feedbacks use of the module instance. */
function instance() {
	const self = {
		secrets: { key: GOOD_KEY },
		room: 'default',
		apiBase: api.apiBase,
		inputLanguages: [],
		outputLanguages: [],
		audioLanguages: [],
		broadcastLive: false,
		// The room's settings as last heard, and (when the room socket is up)
		// as they can be trusted to be now.
		settings: null,
		liveSettings: undefined,
		answered: [],
		roomAnswered: (answer) => self.answered.push(answer),
		startsPending: 0,
		get starting() {
			return this.startsPending > 0
		},
		lastError: null,
		logs: [],
		connection: null,
		log: (level, message) => self.logs.push(`${level}: ${message}`),
		updateStatus: (status) => (self.connection = status),
		beginStart: () => self.startsPending++,
		endStart: () => self.startsPending--,
		actionFailed: (failure) => (self.lastError = { ...failure, at: Date.now() }),
		actionSucceeded: () => (self.lastError = null),
		loadLanguages: async () => {},
		setActionDefinitions: (definitions) => (self.actions = definitions),
		setFeedbackDefinitions: (definitions) => (self.feedbacks = definitions),
	}
	UpdateActions(self)
	UpdateFeedbacks(self)
	return self
}

const run = async (action, options = {}) => self.actions[action].callback({ options })
const feedback = (id, options = {}) => self.feedbacks[id].callback({ options })
const sent = () => api.requests.map((r) => `${r.method} ${r.path}${r.body ? ` ${r.body}` : ''}`)

test('every signal is sent as its v3 request, with the key in a header', async () => {
	const expected = {
		'captions:stream:start': 'POST /v3/rooms/default/start',
		'captions:stream:stop': 'POST /v3/rooms/default/stop {"by":"Companion"}',
		'captions:stream:clear': 'POST /v3/rooms/default/clear',
		'captions:pending:on': 'PATCH /v3/rooms/default/settings {"pending":true}',
		'captions:pending:off': 'PATCH /v3/rooms/default/settings {"pending":false}',
		'captions:visibility:hide': 'PATCH /v3/rooms/default/settings {"visible":false}',
		'captions:visibility:show': 'PATCH /v3/rooms/default/settings {"visible":true}',
	}
	assert.deepEqual(SIMPLE_SIGNALS.map((s) => s.id).sort(), Object.keys(expected).sort())

	for (const [signal, request] of Object.entries(expected)) {
		api.reset()
		if (signal === 'captions:stream:stop') api.current = live()
		await run('send_signal', { signal })
		assert.deepEqual(sent(), [request], signal)
		assert.equal(api.requests[0].auth, `Bearer ${GOOD_KEY}`)
		assert.equal(api.requests[0].search, '', 'the key is never in the URL')
		assert.equal(self.lastError, null, signal)
	}
})

test('the room in the connection settings is the one addressed', async () => {
	self.room = 'main hall'
	await run('send_signal', { signal: 'captions:stream:clear' })
	assert.deepEqual(sent(), ['POST /v3/rooms/main%20hall/clear'])
	assert.equal(self.lastError.code, 'room_not_found')
})

test('setting the language and the translations', async () => {
	await run('language_select', { language: 'en-US' })
	await run('translation_add', { language: 'es', audio: 'keep' })
	await run('translation_add', { language: 'fr', audio: 'on' })
	await run('translation_add', { language: 'es', audio: 'off' })
	await run('translation_remove', { language: 'fr' })
	assert.deepEqual(sent(), [
		'PATCH /v3/rooms/default/settings {"language":"en-US"}',
		'PUT /v3/rooms/default/translations/es',
		'PUT /v3/rooms/default/translations/fr {"audio":true}',
		'PUT /v3/rooms/default/translations/es {"audio":false}',
		'DELETE /v3/rooms/default/translations/fr',
	])
	assert.deepEqual(api.settings.translations, ['es'])
	assert.equal(self.lastError, null)
})

test('the languages come from the API, sorted by what each can be used for', async () => {
	const languages = await getLanguagesFromAPI(GOOD_KEY, api.apiBase)
	assert.deepEqual(sent(), ['GET /v3/languages'])
	assert.deepEqual(
		languages.input.map((l) => l.id),
		['en', 'es', 'mi', 'multi'],
	)
	assert.deepEqual(
		languages.output.map((l) => l.id),
		['en', 'es', 'mi', 'bi'],
	)
	assert.deepEqual(languages.audio, [
		{ id: 'en', label: 'English' },
		{ id: 'es', label: 'Spanish' },
	])

	await assert.rejects(getLanguagesFromAPI('ck_wrong', api.apiBase), { code: 'invalid_api_key' })
})

test('a scene offers only the languages with a voice as spoken audio', () => {
	self.inputLanguages = [{ id: 'en', label: 'English' }]
	self.outputLanguages = [
		{ id: 'es', label: 'Spanish' },
		{ id: 'mi', label: 'Māori' },
	]
	self.audioLanguages = [{ id: 'es', label: 'Spanish' }]
	UpdateActions(self)
	const [language, translations, audio] = self.actions.languages_set.options
	assert.deepEqual(
		language.choices.map((c) => c.id),
		['keep', 'en'],
	)
	assert.deepEqual(
		translations.choices.map((c) => c.id),
		['es', 'mi'],
	)
	assert.deepEqual(
		audio.choices.map((c) => c.id),
		['es'],
	)
})

test('setting a language scene replaces both lists', async () => {
	await run('translation_add', { language: 'ko', audio: 'on' })
	api.requests.length = 0

	// A spoken language is translated to as well, listed or not.
	await run('languages_set', { language: 'en-US', translations: ['es', 'fr'], audio: ['fr', 'de'] })
	// The transcription language can be left alone, and empty lists clear the room's.
	await run('languages_set', { language: 'keep', translations: [], audio: [] })
	assert.deepEqual(sent(), [
		'PATCH /v3/rooms/default/settings {"language":"en-US","translations":["es","fr","de"],"audioTranslations":["fr","de"]}',
		'PATCH /v3/rooms/default/settings {"translations":[],"audioTranslations":[]}',
	])
	assert.equal(api.settings.language, 'en-US')
	assert.deepEqual(api.settings.translations, [])
	assert.equal(self.lastError, null)
})

test('a start shows as starting until it is answered', async () => {
	api.startDelayMs = 200
	const started = run('send_signal', { signal: 'captions:stream:start' })
	await until('starting', () => self.starting)
	assert.equal(feedback('session_starting'), true)
	await started
	assert.equal(self.starting, false)
	assert.equal(feedback('session_starting'), false)
	assert.equal(self.lastError, null)
})

test('a refused start says why, and stops showing as starting', async () => {
	api.startRefusal = 'no_dashboard'
	await run('send_signal', { signal: 'captions:stream:start' })
	assert.equal(self.starting, false)
	assert.equal(self.lastError.kind, 'captions:stream:start')
	assert.equal(self.lastError.code, 'no_dashboard')
	assert.match(self.lastError.message, /No dashboard has signals turned on/)
	assert.equal(self.connection, null, "a refused action isn't a failed connection")

	assert.equal(feedback('action_failed', { kind: 'any' }), true)
	assert.equal(feedback('action_failed', { kind: 'captions:stream:start' }), true)
	assert.equal(feedback('action_failed', { kind: 'captions:stream:stop' }), false)

	// The feedback is a flash; the reason stays until an action succeeds.
	self.lastError.at -= FAILURE_SHOW_MS
	assert.equal(feedback('action_failed', { kind: 'any' }), false)
	await run('send_signal', { signal: 'captions:stream:clear' })
	assert.equal(self.lastError, null)
})

test('starting what is live, or stopping what is not, is not a failure', async () => {
	await run('send_signal', { signal: 'captions:stream:stop' })
	assert.equal(self.lastError, null)
	api.current = live()
	await run('send_signal', { signal: 'captions:stream:start' })
	assert.equal(self.lastError, null)
	assert.ok(self.logs.some((line) => line.startsWith('info:') && line.includes('already_live')))
})

test('a refused key is an authentication failure', async () => {
	self.secrets.key = 'ck_wrong'
	await run('send_signal', { signal: 'captions:stream:clear' })
	assert.equal(self.lastError.code, 'invalid_api_key')
	assert.equal(self.connection, 'authentication_failure')
})

test('no key, and an API that cannot be reached, are failures too', async () => {
	self.secrets.key = ''
	await run('send_signal', { signal: 'captions:stream:clear' })
	assert.equal(self.lastError.code, 'missing_api_key')
	assert.equal(api.requests.length, 0)

	self.secrets.key = GOOD_KEY
	self.apiBase = 'http://127.0.0.1:1/v3'
	await run('language_select', { language: 'en' })
	assert.equal(self.lastError.kind, 'language')
	assert.equal(self.lastError.code, 'unreachable')
})

test('a language CaptionKit does not translate to is a failed translation', async () => {
	await run('translation_add', { language: 'xx', audio: 'keep' })
	assert.equal(self.lastError.kind, 'translation')
	assert.equal(self.lastError.code, 'unknown_language')
})

test('toggling captions starts an offline room and stops a live one', async () => {
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/start'])
	assert.equal(api.current.live, true)

	self.broadcastLive = true
	api.requests.length = 0
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/stop {"by":"Companion"}'])
	assert.equal(api.current.live, false)
})

test('toggling captions while a start is on its way calls it off', async () => {
	api.startDelayMs = 300
	const started = run('toggle', { what: 'captions' })
	await until('the start reaching the API', () => self.starting && api.pendingStart)
	api.requests.length = 0
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/stop {"by":"Companion"}'])
	await started
	assert.equal(api.current.live, false)
	// The start was refused as cancelled, which is what the button asked for.
	assert.equal(self.lastError?.code, 'cancelled')
})

test('a stop that finds a start already refused does not start again', async () => {
	self.startsPending = 1
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/stop {"by":"Companion"}'])
})

test('toggling captions goes by what CaptionKit says when the module is out of date', async () => {
	// The module thinks the room is offline; it is live.
	api.current = live()
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/start', 'POST /v3/rooms/default/stop {"by":"Companion"}'])
	assert.equal(api.current.live, false)

	// The module thinks the room is live; it is offline.
	self.broadcastLive = true
	api.requests.length = 0
	await run('toggle', { what: 'captions' })
	assert.deepEqual(sent(), ['POST /v3/rooms/default/stop {"by":"Companion"}', 'POST /v3/rooms/default/start'])
	assert.equal(api.current.live, true)
	assert.equal(self.lastError, null)
})

test('toggling hide/show and starting soon goes by the room socket, without reading', async () => {
	self.liveSettings = { visible: true, pending: false }
	await run('toggle', { what: 'visibility' })
	await run('toggle', { what: 'pending' })
	self.liveSettings = { visible: false, pending: true }
	await run('toggle', { what: 'visibility' })
	await run('toggle', { what: 'pending' })
	// A room with no settings saved yet shows its captions.
	self.liveSettings = null
	await run('toggle', { what: 'visibility' })
	assert.deepEqual(sent(), [
		'PATCH /v3/rooms/default/settings {"visible":false}',
		'PATCH /v3/rooms/default/settings {"pending":true}',
		'PATCH /v3/rooms/default/settings {"visible":true}',
		'PATCH /v3/rooms/default/settings {"pending":false}',
		'PATCH /v3/rooms/default/settings {"visible":false}',
	])
})

test('a changed setting is answered with the room, which the module takes', async () => {
	await run('send_signal', { signal: 'captions:visibility:hide' })
	assert.equal(self.answered.length, 1)
	assert.equal(self.answered[0].slug, 'default')
	assert.equal(self.answered[0].settings.visible, false)

	await run('translation_add', { language: 'es', audio: 'keep' })
	assert.deepEqual(self.answered[1].settings.translations, ['es'])

	// A refused action answers with nothing to take.
	await run('translation_add', { language: 'xx', audio: 'keep' })
	assert.equal(self.answered.length, 2)
})

test('with the room socket down, toggling hide/show and starting soon reads the room first', async () => {
	await run('toggle', { what: 'visibility' })
	assert.deepEqual(sent(), ['GET /v3/rooms/default', 'PATCH /v3/rooms/default/settings {"visible":false}'])
	api.requests.length = 0
	await run('toggle', { what: 'visibility' })
	assert.deepEqual(sent(), ['GET /v3/rooms/default', 'PATCH /v3/rooms/default/settings {"visible":true}'])

	api.requests.length = 0
	await run('toggle', { what: 'pending' })
	await run('toggle', { what: 'pending' })
	assert.deepEqual(sent(), [
		'GET /v3/rooms/default',
		'PATCH /v3/rooms/default/settings {"pending":true}',
		'GET /v3/rooms/default',
		'PATCH /v3/rooms/default/settings {"pending":false}',
	])
})

test('a toggle that cannot read the room changes nothing', async () => {
	self.room = 'nope'
	await run('toggle', { what: 'visibility' })
	assert.deepEqual(sent(), ['GET /v3/rooms/nope'])
	assert.equal(self.lastError.code, 'room_not_found')
})

test('the live feedback follows the room', () => {
	assert.equal(feedback('session_live'), false)
	self.broadcastLive = true
	assert.equal(feedback('session_live'), true)
})

test('the "is live" language feedbacks follow the running session, not the room\'s settings', () => {
	const speaker = (language) => feedback('speaker_language_live', { language })
	const translation = (language) => feedback('translation_language_live', { language })

	// Set on the room, but nothing is running.
	self.settings = { language: 'en', translations: ['es'] }
	assert.equal(speaker('en'), false)
	assert.equal(translation('es'), false)

	// Running in English with Spanish, whatever the room is set to since.
	self.broadcastLive = true
	self.broadcastStatus = live().status
	self.settings = { language: 'fr', translations: ['ko'] }
	assert.equal(speaker('en'), true)
	assert.equal(speaker('fr'), false)
	assert.equal(translation('es'), true)
	assert.equal(translation('ko'), false)
})

test('a "Toggle Captions" action from before v1.3 becomes the toggle for captions', () => {
	const actions = [
		{ id: 'a1', controlId: 'c1', actionId: 'toggle_captions', options: {} },
		{ id: 'a2', controlId: 'c1', actionId: 'send_signal', options: { signal: 'captions:stream:clear' } },
	]
	const upgrade = UpgradeScripts.at(-1)
	const result = upgrade({}, { config: null, secrets: null, actions, feedbacks: [] })

	assert.deepEqual(result.updatedActions, [
		{ id: 'a1', controlId: 'c1', actionId: 'toggle', options: { what: 'captions' } },
	])
	assert.deepEqual(result.updatedFeedbacks, [])
})

test("the settings feedbacks follow the room's settings", () => {
	// Nothing heard yet: nothing is lit.
	assert.equal(feedback('captions_hidden'), false)
	assert.equal(feedback('starting_soon_message'), false)
	assert.equal(feedback('language_selected', { language: 'en' }), false)

	self.settings = { visible: false, pending: true, language: 'fr' }
	assert.equal(feedback('captions_hidden'), true)
	assert.equal(feedback('starting_soon_message'), true)
	assert.equal(feedback('language_selected', { language: 'fr' }), true)
	assert.equal(feedback('language_selected', { language: 'en' }), false)

	self.settings = { visible: true, pending: false, language: 'en' }
	assert.equal(feedback('captions_hidden'), false)
	assert.equal(feedback('starting_soon_message'), false)
	assert.equal(feedback('language_selected', { language: 'en' }), true)
})

test("the scene feedback is on while the room's languages are exactly the scene's", () => {
	const scene = { language: 'en', translations: ['es', 'fr'], audio: ['es'] }
	assert.equal(feedback('languages_active', scene), false)

	// The order of a list doesn't matter.
	self.settings = { language: 'en', translations: ['fr', 'es'], audioTranslations: ['es'] }
	assert.equal(feedback('languages_active', scene), true)
	// A scene that leaves the transcription language alone matches any.
	assert.equal(feedback('languages_active', { ...scene, language: 'keep' }), true)
	// A spoken language counts as a translation, listed or not.
	assert.equal(feedback('languages_active', { language: 'en', translations: ['fr'], audio: ['es'] }), true)

	assert.equal(feedback('languages_active', { ...scene, language: 'de' }), false)
	assert.equal(feedback('languages_active', { ...scene, translations: ['es'] }), false)
	assert.equal(feedback('languages_active', { ...scene, audio: [] }), false)

	self.settings = { language: 'en', translations: ['es', 'fr', 'ko'], audioTranslations: ['es'] }
	assert.equal(feedback('languages_active', scene), false)
})

test('the variables show the running broadcast, or else what the room is set to', () => {
	const room = {
		id: 'p',
		slug: 'default',
		name: 'Main room',
		settings: { visible: false, pending: true, language: 'fr', translations: ['de', 'it'] },
		...live(),
	}

	// Live: the languages the broadcast started with, not the room's next ones.
	const whileLive = variableValues({ room, starting: false, lastError: null })
	assert.equal(whileLive.status_text, 'LIVE')
	assert.equal(whileLive.language, 'en')
	assert.equal(whileLive.translations, 'es')
	assert.equal(whileLive.session_id, 's1')
	assert.equal(whileLive.room_name, 'Main room')
	assert.equal(whileLive.captions_visible, false)
	assert.equal(whileLive.starting_soon_message, true)

	const whileOffline = variableValues({ room: { ...room, live: false, status: null }, starting: true, lastError: null })
	assert.equal(whileOffline.status_text, 'STARTING')
	assert.equal(whileOffline.language, 'fr')
	assert.equal(whileOffline.translations, 'de, it')
	assert.equal(whileOffline.session_id, '')

	// Nothing heard yet, and an action that failed.
	const unknown = variableValues({
		room: null,
		starting: false,
		lastError: { message: 'No dashboard has signals turned on for that room.', code: 'no_dashboard' },
	})
	assert.equal(unknown.status_text, 'OFFLINE')
	assert.equal(unknown.language, '')
	assert.equal(unknown.room_name, '')
	assert.equal(unknown.captions_visible, true)
	assert.equal(unknown.starting_soon_message, false)
	assert.equal(unknown.last_error_code, 'no_dashboard')
})
