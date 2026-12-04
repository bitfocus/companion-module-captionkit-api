import type {
	CompanionStaticUpgradeScript,
	CompanionUpgradeContext,
	CompanionStaticUpgradeResult,
	CompanionStaticUpgradeProps,
} from '@companion-module/base'
import type { ModuleConfig, ModuleSecrets } from './config.js'

export const UpgradeScripts: CompanionStaticUpgradeScript<ModuleConfig, ModuleSecrets>[] = [
	/*
	 * Place your upgrade scripts here
	 * Remember that once it has been added it cannot be removed!
	 */
	function (
		context: CompanionUpgradeContext<ModuleConfig>,
		_props: CompanionStaticUpgradeProps<ModuleConfig, ModuleSecrets>,
	): CompanionStaticUpgradeResult<ModuleConfig, ModuleSecrets> {
		return {
			updatedConfig: {
				// Key will be removed - moving to secrets
			},
			updatedSecrets: {
				// Migrate existing API key from config to secrets
				// Ensure it's a string, even if it was undefined
				key: context.currentConfig.key?.toString() || '',
			},
			updatedActions: [],
			updatedFeedbacks: [],
		}
	},
	// "Toggle Captions" (builds from before v1.3) became the "Toggle" action,
	// which also toggles hide/show and "Starting soon".
	function (
		_context: CompanionUpgradeContext<ModuleConfig>,
		props: CompanionStaticUpgradeProps<ModuleConfig, ModuleSecrets>,
	): CompanionStaticUpgradeResult<ModuleConfig, ModuleSecrets> {
		const updatedActions = props.actions.filter((action) => action.actionId === 'toggle_captions')
		for (const action of updatedActions) {
			action.actionId = 'toggle'
			action.options = { what: 'captions' }
		}
		return {
			updatedConfig: null,
			updatedSecrets: null,
			updatedActions,
			updatedFeedbacks: [],
		}
	},
]
