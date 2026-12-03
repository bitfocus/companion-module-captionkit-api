import { combineRgb } from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import { FAILURE_SHOW_MS, LANGUAGE_KIND, SIMPLE_SIGNALS, TRANSLATION_KIND } from './constants.js'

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
