import type { DropdownChoice } from '@companion-module/base'

// CaptionKit API v3: rooms, their settings, start/stop and the room socket.
export const API_BASE = 'https://api.getcaptionkit.com/v3'

// The language lists have no v3 endpoint yet; they are public and unchanged on v2.
export const LANGUAGES_BASE = 'https://api.captionkit.com/v2/languages'

// An account's main room.
export const DEFAULT_ROOM = 'default'

export interface DropdownChoiceWithButtonText extends DropdownChoice {
	buttonText: string
}

// The ids are the v2 signal names. They are kept so buttons made with earlier
// versions of the module keep working; api.ts turns each into its v3 request.
export const SIMPLE_SIGNALS: DropdownChoiceWithButtonText[] = [
	{ id: 'captions:stream:start', label: 'Start streaming captions', buttonText: 'Start captions' },
	{ id: 'captions:stream:stop', label: 'Stop streaming captions', buttonText: 'Stop captions' },
	{ id: 'captions:stream:clear', label: 'Clear caption text', buttonText: 'Clear captions' },
	{ id: 'captions:pending:on', label: 'Turn on "Starting soon" message', buttonText: 'Starting soon' },
	{ id: 'captions:pending:off', label: 'Turn off "Starting soon" message', buttonText: 'Clear starting soon' },
	{ id: 'captions:visibility:hide', label: 'Temporarily hide captions', buttonText: 'Hide captions' },
	{ id: 'captions:visibility:show', label: 'Show captions', buttonText: 'Show captions' },
] as const

export const START_SIGNAL = 'captions:stream:start'
export const STOP_SIGNAL = 'captions:stream:stop'

// What a failed action is filed under, so a button can show its own failures:
// a signal's id, or one of these.
export const LANGUAGE_KIND = 'language'
export const TRANSLATION_KIND = 'translation'
export const LANGUAGES_KIND = 'languages'

// How long the "action failed" feedback stays on after a failure.
export const FAILURE_SHOW_MS = 10_000
