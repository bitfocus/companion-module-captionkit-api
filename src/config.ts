import { type SomeCompanionConfigField } from '@companion-module/base'
import { DEFAULT_ROOM } from './constants.js'

export interface ModuleConfig {
	key?: string // Only when upgrading from a version that had the key in config - will be moved to secrets
	room?: string // The room to control: its slug or id. Empty means the main room.
}

export interface ModuleSecrets {
	key: string
}

export function GetConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'Configuration Help',
			value: `<p>Start by setting up a CaptionKit API Key.This is your way to keep your API requests safe and secure.</p>
					<p>In CaptionKit, navigate to <strong>⚙️ Account settings</strong> and scroll down to <strong>API Keys</strong>,
					then click <strong>Create a new key</strong>. Give your API a label then confirm.
					<p>In future CaptionKit will support multiple API keys, so make sure to use a descriptive label. API keys are
					unique to your account and should be kept secret. If you believe your API key has been compromised,	you can
					delete it and create a new one at any time.</p>
					<p>Once done, enter your API key below.</p>`,
			width: 12,
		},
		{
			type: 'secret-text',
			id: 'key',
			label: 'CaptionKit API Key',
			width: 12,
		},
		{
			type: 'textinput',
			id: 'room',
			label: 'Room',
			tooltip: `The room this connection controls and watches, by its slug. Your main room is "${DEFAULT_ROOM}".`,
			default: DEFAULT_ROOM,
			width: 6,
		},
	]
}
