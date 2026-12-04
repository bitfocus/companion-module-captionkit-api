import { InstanceStatus } from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import {
	LANGUAGE_KIND,
	LANGUAGES_KIND,
	SIMPLE_SIGNALS,
	START_SIGNAL,
	STOP_SIGNAL,
	TRANSLATION_KIND,
} from './constants.js'
import {
	ApiError,
	addTranslationRequest,
	apiRequest,
	languageRequest,
	languagesRequest,
	removeTranslationRequest,
	roomRequest,
	signalRequest,
	type ApiRequest,
	type Room,
	type RoomSettings,
} from './api.js'
import { sceneFields, sceneFromOptions } from './scene.js'

// Refusals that mean the room is already as the button wants it.
const HARMLESS_CODES = ['already_live', 'not_live']

/** How a request went: the API's answer, or the code it (or the module) refused with. */
interface Outcome<T> {
	answer?: T
	code?: string
}

const signalLabel = (signal: string) => SIMPLE_SIGNALS.find((s) => s.id === signal)?.label ?? signal

/**
 * Send a request to the API for an action, log how it went, and show a
 * failure on the buttons. `kind` is what a failure is filed under.
 *
 * The connection status belongs to the room socket, so a refused action
 * only changes it when the key itself was refused.
 */
async function send<T = unknown>(
	self: ModuleInstance,
	kind: string,
	what: string,
	request: ApiRequest | null,
): Promise<Outcome<T>> {
	const failed = (code: string, message: string): Outcome<T> => {
		self.log('warn', `${what}: ${message} (${code})`)
		self.actionFailed({ kind, code, message })
		return { code }
	}

	if (!request) {
		return failed('unknown_action', 'Not something this module can send')
	}
	if (!self.secrets.key) {
		return failed('missing_api_key', 'No API key is set')
	}

	try {
		const answer = await apiRequest<T>(self.secrets.key, request, self.apiBase)
		self.log('debug', `${what}: done`)
		self.actionSucceeded()
		self.roomAnswered(answer)
		return { answer }
	} catch (error) {
		if (!(error instanceof ApiError)) {
			const timedOut = error instanceof Error && error.name === 'TimeoutError'
			return timedOut
				? failed('timeout', "CaptionKit didn't answer in time")
				: failed('unreachable', `CaptionKit could not be reached (${String(error)})`)
		}
		if (HARMLESS_CODES.includes(error.code)) {
			self.log('info', `${what}: ${error.message} (${error.code})`)
			self.actionSucceeded()
			return { code: error.code }
		}
		if (error.isAuthFailure) {
			self.updateStatus(InstanceStatus.AuthenticationFailure, error.message)
		}
		return failed(error.code, error.message)
	}
}

/** Send one of the module's signals. A start shows as starting until it is answered. */
async function sendSignal(self: ModuleInstance, signal: string): Promise<Outcome<unknown>> {
	const request = signalRequest(signal, self.room)
	if (signal !== START_SIGNAL) {
		return send(self, signal, signalLabel(signal), request)
	}
	self.beginStart()
	try {
		return await send(self, signal, signalLabel(signal), request)
	} finally {
		self.endStart()
	}
}

/**
 * Start captions if the room is offline, stop them if it is live. A start
 * that is still waiting on the dashboard counts as live: stopping calls it
 * off.
 *
 * What the module last heard can be out of date (the room socket was down,
 * or a broadcast ended a moment ago), so if CaptionKit says the room was
 * already the other way, the opposite is sent instead.
 */
async function toggleCaptions(self: ModuleInstance): Promise<void> {
	const starting = self.starting
	const stop = self.broadcastLive || starting
	const { code } = await sendSignal(self, stop ? STOP_SIGNAL : START_SIGNAL)
	if (stop && code === 'not_live' && !starting) {
		// (Not when it was a start being called off: that start has since
		// been refused, and the button was pressed to stop it.)
		await sendSignal(self, START_SIGNAL)
	} else if (!stop && code === 'already_live') {
		await sendSignal(self, STOP_SIGNAL)
	}
}

/**
 * Flip one of the room's on/off settings. The room socket says which way it
 * is now; while that is down, the room is read first to find out.
 */
async function toggleSetting(
	self: ModuleInstance,
	isOn: (settings: RoomSettings) => boolean,
	onSignal: string,
	offSignal: string,
): Promise<void> {
	let settings = self.liveSettings
	if (settings === undefined) {
		const { answer } = await send<Room>(self, onSignal, 'Read the room', roomRequest(self.room))
		if (!answer) return
		settings = answer.settings
	}
	await sendSignal(self, isOn(settings ?? {}) ? offSignal : onSignal)
}

export function UpdateActions(self: ModuleInstance): void {
	self.setActionDefinitions({
		send_signal: {
			name: 'Send Signal',
			options: [
				{
					id: 'signal',
					type: 'dropdown',
					label: 'Signal type',
					choices: SIMPLE_SIGNALS,
					default: START_SIGNAL,
				},
			],
			callback: async (event) => {
				await sendSignal(self, String(event.options.signal))
			},
		},

		toggle: {
			name: 'Toggle',
			description:
				'Flip something to the opposite of how it is now. Starting captions needs a dashboard open with Signals turned on.',
			options: [
				{
					id: 'what',
					type: 'dropdown',
					label: 'Toggle',
					choices: [
						{ id: 'captions', label: 'Start / stop captions' },
						{ id: 'visibility', label: 'Hide / show captions' },
						{ id: 'pending', label: '"Starting soon" message on / off' },
					],
					default: 'captions',
				},
			],
			callback: async (event) => {
				switch (event.options.what) {
					case 'visibility':
						// Shown unless the room says otherwise.
						return toggleSetting(
							self,
							(settings) => settings.visible === false,
							'captions:visibility:hide',
							'captions:visibility:show',
						)
					case 'pending':
						return toggleSetting(
							self,
							(settings) => settings.pending === true,
							'captions:pending:on',
							'captions:pending:off',
						)
					default:
						return toggleCaptions(self)
				}
			},
		},

		language_select: {
			name: 'Set transcription language',
			options: [
				{
					id: 'language',
					type: 'dropdown',
					label: 'Language',
					choices: self.inputLanguages,
					default: 'en',
				},
			],
			callback: async (event) => {
				const language = String(event.options.language)
				await send(
					self,
					LANGUAGE_KIND,
					`Set transcription language to ${language}`,
					languageRequest(self.room, language),
				)
			},
		},

		translation_add: {
			name: 'Add translation language',
			description: 'Takes effect from the next time captions start. Adding one that is already there changes nothing.',
			options: [
				{
					id: 'language',
					type: 'dropdown',
					label: 'Language',
					choices: self.outputLanguages,
					default: 'es',
				},
				{
					id: 'audio',
					type: 'dropdown',
					label: 'Spoken audio',
					choices: [
						{ id: 'keep', label: 'Leave as it is' },
						{ id: 'on', label: 'Turn on' },
						{ id: 'off', label: 'Turn off' },
					],
					default: 'keep',
				},
			],
			callback: async (event) => {
				const language = String(event.options.language)
				const audio = event.options.audio === 'on' ? true : event.options.audio === 'off' ? false : undefined
				await send(
					self,
					TRANSLATION_KIND,
					`Add translation language ${language}`,
					addTranslationRequest(self.room, language, audio),
				)
			},
		},

		translation_remove: {
			name: 'Remove translation language',
			description: 'Takes effect from the next time captions start. Its spoken audio is removed with it.',
			options: [
				{
					id: 'language',
					type: 'dropdown',
					label: 'Language',
					choices: self.outputLanguages,
					default: 'es',
				},
			],
			callback: async (event) => {
				const language = String(event.options.language)
				await send(
					self,
					TRANSLATION_KIND,
					`Remove translation language ${language}`,
					removeTranslationRequest(self.room, language),
				)
			},
		},

		languages_set: {
			name: 'Set language scene',
			description:
				'Sets the transcription language, the translation languages and which of them are spoken, in one go: the languages for one kind of service on one button. The two lists replace what the room has, so leave them empty for none. Takes effect from the next time captions start.',
			options: sceneFields(self.inputLanguages, self.outputLanguages, 'Leave as it is'),
			callback: async (event) => {
				await send(
					self,
					LANGUAGES_KIND,
					'Set language scene',
					languagesRequest(self.room, sceneFromOptions(event.options)),
				)
			},
		},

		reloadLanguages: {
			name: 'Reload languages',
			options: [],
			callback: async () => {
				await self.loadLanguages()
			},
		},
	})
}
