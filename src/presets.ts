import {
	type CompanionPresetDefinition,
	type CompanionPresetDefinitions,
	type CompanionPresetFeedback,
	combineRgb,
} from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import { LANGUAGES_KIND, SIMPLE_SIGNALS, START_SIGNAL, STOP_SIGNAL } from './constants.js'
import { sceneOfRoom, sceneOptions } from './scene.js'

type PresetFeedback = CompanionPresetFeedback

// The room is live: the tally light.
const live = {
	feedbackId: 'session_live',
	options: {},
	style: {
		bgcolor: combineRgb(204, 0, 0),
		color: combineRgb(255, 255, 255),
	},
} satisfies PresetFeedback

// A start sent from here is waiting on the dashboard.
const starting = {
	feedbackId: 'session_starting',
	options: {},
	style: {
		bgcolor: combineRgb(255, 170, 0),
		color: combineRgb(0, 0, 0),
	},
} satisfies PresetFeedback

// One of the room's settings is on: captions hidden, the "Starting soon"
// message showing, a language scene in use.
const settingOn = (feedbackId: string, options: PresetFeedback['options'] = {}): PresetFeedback => ({
	feedbackId,
	options,
	style: {
		bgcolor: combineRgb(0, 102, 204),
		color: combineRgb(255, 255, 255),
	},
})
const hidden = settingOn('captions_hidden')
const startingSoon = settingOn('starting_soon_message')

// CaptionKit couldn't do what one kind of action asked.
const failed = (kind: string, text: string): PresetFeedback => ({
	feedbackId: 'action_failed',
	options: { kind },
	style: {
		bgcolor: combineRgb(255, 255, 255),
		color: combineRgb(204, 0, 0),
		text,
	},
})

export function UpdatePresets(self: ModuleInstance): void {
	const presets: CompanionPresetDefinitions = {
		captionStatus: {
			type: 'button',
			category: 'Status',
			name: 'Caption status',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(102, 102, 102),
				text: 'Captions\\nOFFLINE',
			},
			steps: [
				{
					down: [],
					up: [],
				},
			],
			feedbacks: [
				// Later feedbacks win, so live shows over starting.
				{ ...starting, style: { ...starting.style, text: 'Captions\\nSTARTING' } },
				{ ...live, style: { ...live.style, text: 'Captions\\nLIVE' } },
			],
		},

		toggleCaptions: {
			type: 'button',
			category: 'Toggles',
			name: 'Start / stop captions',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: 'Start\\ncaptions',
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'captions' } }], up: [] }],
			feedbacks: [
				{ ...starting, style: { ...starting.style, text: 'Starting…' } },
				{ ...live, style: { ...live.style, text: 'Stop\\ncaptions' } },
				failed(START_SIGNAL, 'Start\\nfailed'),
			],
		},

		toggleVisibility: {
			type: 'button',
			category: 'Toggles',
			name: 'Hide / show captions',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: 'Hide\\ncaptions',
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'visibility' } }], up: [] }],
			feedbacks: [{ ...hidden, style: { ...hidden.style, text: 'Show\\ncaptions' } }],
		},

		togglePending: {
			type: 'button',
			category: 'Toggles',
			name: 'Starting soon on / off',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: 'Starting\\nsoon',
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'pending' } }], up: [] }],
			feedbacks: [{ ...startingSoon, style: { ...startingSoon.style, text: 'Starting soon\\nON' } }],
		},

		reloadLanguages: {
			type: 'button',
			category: 'Utilities',
			name: 'Reload languages',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: 'Reload languages',
			},
			steps: [
				{
					down: [
						{
							actionId: 'reloadLanguages',
							options: {},
						},
					],
					up: [],
				},
			],
			feedbacks: [],
		},
	}

	// Start/stop buttons double as a tally light for the live session, and
	// the start button shows a start on its way or one that failed. The hide
	// and "Starting soon" buttons light up while theirs is how the room is.
	const signalFeedbacks: Record<string, PresetFeedback[]> = {
		'captions:visibility:hide': [hidden],
		'captions:pending:on': [startingSoon],
		[START_SIGNAL]: [
			{ ...starting, style: { ...starting.style, text: 'Starting…' } },
			live,
			failed(START_SIGNAL, 'Start\\nfailed'),
		],
		[STOP_SIGNAL]: [live],
	}

	for (const signal of SIMPLE_SIGNALS) {
		const preset: CompanionPresetDefinition = {
			type: 'button',
			category: 'Signals',
			name: signal.buttonText,
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: signal.buttonText,
			},
			steps: [
				{
					down: [
						{
							actionId: 'send_signal',
							options: {
								signal: signal.id,
							},
						},
					],
					up: [],
				},
			],
			feedbacks: signalFeedbacks[signal.id] ?? [],
		}
		presets[signal.id] = preset
	}

	// The languages the room has right now, as a scene button: set the room up
	// for a service in the dashboard, then drop this on a page to keep it.
	const scene = sceneOfRoom(self.settings)
	if (scene) {
		const options = sceneOptions(scene)
		presets['language_scene'] = {
			type: 'button',
			category: 'Language scenes',
			name: "The room's languages now",
			style: {
				size: 'auto',
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: ['Scene', scene.language, scene.translations.join(' ')].filter(Boolean).join('\\n'),
			},
			steps: [{ down: [{ actionId: 'languages_set', options }], up: [] }],
			feedbacks: [settingOn('languages_active', options), failed(LANGUAGES_KIND, 'Scene\\nfailed')],
		}
	}

	self.setPresetDefinitions(presets)
}
