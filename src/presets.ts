import {
	type CompanionPresetDefinition,
	type CompanionPresetDefinitions,
	type CompanionPresetFeedback,
	combineRgb,
} from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import { LANGUAGES_KIND, SIMPLE_SIGNALS, START_SIGNAL, STOP_SIGNAL } from './constants.js'
import { sceneOfRoom, sceneOptions } from './scene.js'
import {
	ICON_CLEAR,
	ICON_HIDDEN,
	ICON_HIDE,
	ICON_NONE,
	ICON_SHOW,
	ICON_STANDBY,
	ICON_STANDBY_WHITE,
	ICON_START,
	ICON_STARTING_MUTED,
	ICON_STATUS_OFF,
	ICON_STATUS_ON,
	ICON_STOP,
	ICON_STOP_RED,
	ICON_VISIBLE,
} from './icons.js'

type PresetFeedback = CompanionPresetFeedback

// The room is live: the tally light.
const live = {
	feedbackId: 'session_live',
	options: {},
	style: {
		bgcolor: combineRgb(239, 68, 68),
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
// "Starting soon" has a colour of its own: the standby green.
const startingSoonOn = settingOn('starting_soon_message')
const startingSoon: PresetFeedback = {
	...startingSoonOn,
	style: { ...startingSoonOn.style, bgcolor: combineRgb(5, 150, 105) },
}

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

// On a button that shows an icon: the feedback's colour behind an icon of its
// own, that icon alone on the button's own colour, or the feedback's text and
// colours with the icon out of the way.
const withIcon = (feedback: PresetFeedback, png64: string): PresetFeedback => ({
	...feedback,
	style: { ...feedback.style, png64 },
})
const iconAlone = (feedback: PresetFeedback, png64: string): PresetFeedback => ({
	feedbackId: feedback.feedbackId,
	options: feedback.options,
	style: { png64 },
})
const insteadOfIcon = (feedback: PresetFeedback): PresetFeedback => withIcon(feedback, ICON_NONE)

export function UpdatePresets(self: ModuleInstance): void {
	const presets: CompanionPresetDefinitions = {
		captionStatus: {
			type: 'button',
			category: 'Status',
			name: 'Caption status',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: '',
				png64: ICON_STATUS_OFF,
			},
			steps: [
				{
					down: [],
					up: [],
				},
			],
			feedbacks: [
				// Later feedbacks win, so live shows over starting.
				iconAlone(starting, ICON_STARTING_MUTED),
				iconAlone(live, ICON_STATUS_ON),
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
				text: '',
				png64: ICON_START,
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'captions' } }], up: [] }],
			feedbacks: [
				iconAlone(starting, ICON_STARTING_MUTED),
				withIcon(live, ICON_STOP),
				insteadOfIcon(failed(START_SIGNAL, 'Start\\nfailed')),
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
				text: '',
				png64: ICON_VISIBLE,
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'visibility' } }], up: [] }],
			// Hidden captions are the state to notice, so they get the tally red.
			feedbacks: [withIcon({ ...hidden, style: { ...hidden.style, bgcolor: live.style.bgcolor } }, ICON_HIDDEN)],
		},

		togglePending: {
			type: 'button',
			category: 'Toggles',
			name: 'Starting soon on / off',
			style: {
				size: 14,
				bgcolor: combineRgb(0, 0, 0),
				color: combineRgb(255, 255, 255),
				text: '',
				png64: ICON_STANDBY,
			},
			steps: [{ down: [{ actionId: 'toggle', options: { what: 'pending' } }], up: [] }],
			feedbacks: [withIcon(startingSoon, ICON_STANDBY_WHITE)],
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

	// The "Starting soon" button lights up while the message is showing. The
	// start button shows a start that failed.
	const signalFeedbacks: Record<string, PresetFeedback[]> = {
		'captions:pending:on': [withIcon(startingSoon, ICON_STANDBY_WHITE)],
		[START_SIGNAL]: [insteadOfIcon(failed(START_SIGNAL, 'Start\\nfailed'))],
	}
	// These buttons are their icons, which carry their own labels.
	const signalIcons: Record<string, string> = {
		[START_SIGNAL]: ICON_START,
		[STOP_SIGNAL]: ICON_STOP_RED,
		'captions:stream:clear': ICON_CLEAR,
		'captions:pending:on': ICON_STANDBY,
		'captions:visibility:hide': ICON_HIDE,
		'captions:visibility:show': ICON_SHOW,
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
				...(signalIcons[signal.id] ? { text: '', png64: signalIcons[signal.id] } : { text: signal.buttonText }),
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
