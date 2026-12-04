import { combineRgb } from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import { sceneFields, sceneFromOptions, sceneIsActive } from './scene.js'
import { FAILURE_SHOW_MS, LANGUAGE_KIND, LANGUAGES_KIND, SIMPLE_SIGNALS, TRANSLATION_KIND } from './constants.js'

export function UpdateFeedbacks(self: ModuleInstance): void {
	self.setFeedbackDefinitions({
		session_live: {
			name: 'Caption session is live',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(204, 0, 0),
				color: combineRgb(255, 255, 255),
			},
			options: [],
			callback: () => self.broadcastLive,
		},

		session_starting: {
			name: 'Captions are starting',
			description:
				'On from when this connection asks CaptionKit to start captions until the dashboard confirms it is recording, or says why it could not.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(255, 170, 0),
				color: combineRgb(0, 0, 0),
			},
			options: [],
			callback: () => self.starting,
		},

		captions_hidden: {
			name: 'Captions are hidden',
			description: 'On while the room has its captions hidden, whoever hid them.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(0, 102, 204),
				color: combineRgb(255, 255, 255),
			},
			options: [],
			callback: () => self.settings?.visible === false,
		},

		starting_soon_message: {
			name: '"Starting soon" message is on',
			description: 'On while the room is showing its "Starting soon" message, whoever turned it on.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(0, 102, 204),
				color: combineRgb(255, 255, 255),
			},
			options: [],
			callback: () => self.settings?.pending === true,
		},

		language_selected: {
			name: 'Transcription language is',
			description:
				"On while this is the room's transcription language: the one the next caption session will listen for.",
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(0, 102, 204),
				color: combineRgb(255, 255, 255),
			},
			options: [
				{
					id: 'language',
					type: 'dropdown',
					label: 'Language',
					choices: self.inputLanguages,
					default: 'en',
				},
			],
			callback: (feedback) => {
				const language = self.settings?.language
				return language !== undefined && language === feedback.options.language
			},
		},

		languages_active: {
			name: 'Language scene is active',
			description:
				'On while the room\'s languages are exactly these: the transcription language, the translation languages and which of them are spoken. Give it the same choices as a button\'s "Set language scene" action and the button shows when its scene is the one in use.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(0, 102, 204),
				color: combineRgb(255, 255, 255),
			},
			options: sceneFields(self.inputLanguages, self.outputLanguages, 'Any'),
			callback: (feedback) => sceneIsActive(sceneFromOptions(feedback.options), self.settings),
		},

		action_failed: {
			name: 'Last action failed',
			description: `On for ${FAILURE_SHOW_MS / 1000} seconds after CaptionKit could not do what a button asked. The reason is in the last_error variable.`,
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(255, 255, 255),
				color: combineRgb(204, 0, 0),
			},
			options: [
				{
					id: 'kind',
					type: 'dropdown',
					label: 'Which action',
					choices: [
						{ id: 'any', label: 'Any action' },
						...SIMPLE_SIGNALS.map(({ id, label }) => ({ id, label })),
						{ id: LANGUAGE_KIND, label: 'Set transcription language' },
						{ id: TRANSLATION_KIND, label: 'Add or remove a translation language' },
						{ id: LANGUAGES_KIND, label: 'Set language scene' },
					],
					default: 'any',
				},
			],
			callback: (feedback) => {
				const failure = self.lastError
				if (!failure || Date.now() - failure.at >= FAILURE_SHOW_MS) return false
				const kind = feedback.options.kind ?? 'any'
				return kind === 'any' || kind === failure.kind
			},
		},
	})
}
