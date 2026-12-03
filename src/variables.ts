import type { ModuleInstance } from './main.js'

export function UpdateVariableDefinitions(self: ModuleInstance): void {
	self.setVariableDefinitions([
		{ variableId: 'live', name: 'Caption session live (true/false)' },
		{ variableId: 'starting', name: 'Captions starting, waiting on the dashboard (true/false)' },
		{ variableId: 'status_text', name: 'Caption session status (LIVE/STARTING/OFFLINE)' },
		{ variableId: 'language', name: 'Active transcription language' },
		{ variableId: 'translations', name: 'Active translation languages' },
		{ variableId: 'session_id', name: 'Broadcast session ID' },
		{ variableId: 'started_at', name: 'Session start time' },
		{ variableId: 'last_error', name: 'Why the last action failed (empty once an action succeeds)' },
		{ variableId: 'last_error_code', name: "The last failed action's error code" },
	])
}
