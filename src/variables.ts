import type { CompanionVariableValues } from '@companion-module/base'
import type { ModuleInstance } from './main.js'
import type { Room } from './api.js'

export function UpdateVariableDefinitions(self: ModuleInstance): void {
	self.setVariableDefinitions([
		{ variableId: 'live', name: 'Caption session live (true/false)' },
		{ variableId: 'starting', name: 'Captions starting, waiting on the dashboard (true/false)' },
		{ variableId: 'status_text', name: 'Caption session status (LIVE/STARTING/OFFLINE)' },
		{ variableId: 'room_name', name: "The room's name" },
		{ variableId: 'language', name: 'Transcription language: of the running session, or the next one' },
		{ variableId: 'translations', name: 'Translation languages: of the running session, or the next one' },
		{ variableId: 'captions_visible', name: 'Captions shown, not hidden (true/false)' },
		{ variableId: 'starting_soon_message', name: '"Starting soon" message on (true/false)' },
		{ variableId: 'session_id', name: 'Broadcast session ID' },
		{ variableId: 'started_at', name: 'Session start time' },
		{ variableId: 'last_error', name: 'Why the last action failed (empty once an action succeeds)' },
		{ variableId: 'last_error_code', name: "The last failed action's error code" },
	])
}

/** What the module knows, as the values of its variables. */
export function variableValues(state: {
	/** The room as last heard, null when it hasn't been. */
	room: Room | null
	starting: boolean
	lastError: { message: string; code: string } | null
}): CompanionVariableValues {
	const { room, starting, lastError } = state
	const live = room?.live ?? false
	const status = live ? (room?.status ?? null) : null
	const settings = room?.settings
	return {
		live,
		starting,
		status_text: live ? 'LIVE' : starting ? 'STARTING' : 'OFFLINE',
		room_name: room?.name ?? '',
		// A running broadcast keeps the languages it started with; a change to
		// the room's settings is for the next one.
		language: status?.options.language ?? settings?.language ?? '',
		translations: (status?.options.translations ?? settings?.translations ?? []).join(', '),
		// Captions are shown unless the room says otherwise.
		captions_visible: settings?.visible !== false,
		starting_soon_message: settings?.pending === true,
		session_id: status?.sessionId ?? '',
		started_at: status ? new Date(status.startedAt).toLocaleTimeString() : '',
		last_error: lastError?.message ?? '',
		last_error_code: lastError?.code ?? '',
	}
}
