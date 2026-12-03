import {
	InstanceBase,
	runEntrypoint,
	InstanceStatus,
	type SomeCompanionConfigField,
	type DropdownChoice,
} from '@companion-module/base'
import { GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { API_BASE, DEFAULT_ROOM, FAILURE_SHOW_MS } from './constants.js'
import { UpdateVariableDefinitions } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions } from './actions.js'
import { UpdateFeedbacks } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { getLanguagesFromAPI, LanguageType } from './languages.js'
import { StatusSocket, type BroadcastStatus, type StatusSnapshot } from './status.js'

/** An action CaptionKit couldn't carry out, as the buttons show it. */
export interface ActionFailure {
	/** What failed: a signal's id, or LANGUAGE_KIND / TRANSLATION_KIND. */
	kind: string
	/** The API's error code, or one of the module's own when it never answered. */
	code: string
	/** Why, written for the person at the buttons. */
	message: string
	at: number
}

export class ModuleInstance extends InstanceBase<ModuleConfig, ModuleSecrets> {
	config!: ModuleConfig // Setup in init()
	secrets!: ModuleSecrets // Setup in init()
	apiBase = API_BASE // Where API v3 is
	inputLanguages: DropdownChoice[] = [] // Spoken languages fetched from the API, for dropdowns and presets
	outputLanguages: DropdownChoice[] = [] // Translation languages fetched from the API, for dropdowns
	broadcastLive = false // Latest live flag from the room's status
	broadcastStatus: BroadcastStatus | null = null // Latest status payload, null when offline
	lastError: ActionFailure | null = null // The last action that failed, until one succeeds
	private statusSnapshot = '' // Change-detection key so heartbeats only update variables/feedbacks when something changed
	private startsPending = 0 // Starts this module has sent that CaptionKit hasn't answered yet
	private failureTimer: ReturnType<typeof setTimeout> | undefined
	private statusSocket: StatusSocket | undefined

	constructor(internal: unknown) {
		super(internal)
	}

	/** The room this connection controls and watches. */
	get room(): string {
		return this.config.room?.trim() || DEFAULT_ROOM
	}

	/** Whether a start sent from here is still waiting on the dashboard. */
	get starting(): boolean {
		return this.startsPending > 0
	}

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets): Promise<void> {
		this.config = config
		this.secrets = secrets

		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks
		this.updateVariableDefinitions() // export variable definitions
		this.updatePresetDefintions() // export presets
		this.publishState()

		this.watchStatus()

		// Not awaited: the languages only fill in dropdowns and presets, and
		// shouldn't hold up (or fail) the connection.
		void this.loadLanguages()
	}

	// When module gets deleted
	async destroy(): Promise<void> {
		this.statusSocket?.stop()
		this.statusSocket = undefined
		clearTimeout(this.failureTimer)
		this.log('debug', 'destroy')
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets): Promise<void> {
		this.config = config
		this.secrets = secrets
		this.watchStatus()
	}

	/** (Re)open the room's status socket with the current key and room. */
	watchStatus(): void {
		this.statusSocket?.stop()
		this.statusSocket = undefined

		// Whatever was showing belongs to the key and room there were before.
		this.setRoomStatus({ live: false, status: null })

		if (!this.secrets.key) {
			this.updateStatus(InstanceStatus.BadConfig, 'Missing API key')
			return
		}

		this.statusSocket = new StatusSocket({
			key: this.secrets.key,
			room: this.room,
			apiBase: this.apiBase,
			onStatus: (snapshot) => this.setRoomStatus(snapshot),
			onConnection: (status, message) => this.updateStatus(status, message),
			log: (level, message) => this.log(level, message),
		})
		this.statusSocket.start()
	}

	/** Take the room's status from the status socket. */
	setRoomStatus({ live, status }: StatusSnapshot): void {
		// lastSeen ticks on every heartbeat, so compare only the fields that drive
		// variables/feedbacks to avoid re-rendering buttons every 30 seconds.
		const snapshot = JSON.stringify({
			live,
			sessionId: status?.sessionId,
			startedAt: status?.startedAt,
			options: status?.options,
		})
		if (snapshot === this.statusSnapshot) return
		this.statusSnapshot = snapshot

		this.broadcastLive = live
		this.broadcastStatus = status
		this.publishState()
	}

	/** A start has been sent; the answer comes once the dashboard is recording. */
	beginStart(): void {
		this.startsPending++
		this.publishState()
	}

	/** A start has been answered, whichever way. */
	endStart(): void {
		this.startsPending = Math.max(0, this.startsPending - 1)
		this.publishState()
	}

	/** An action couldn't be carried out: show why until one succeeds. */
	actionFailed(failure: Omit<ActionFailure, 'at'>): void {
		this.lastError = { ...failure, at: Date.now() }
		// The feedback turns itself off; buttons need telling when it has.
		clearTimeout(this.failureTimer)
		this.failureTimer = setTimeout(() => this.checkFeedbacks('action_failed'), FAILURE_SHOW_MS + 50)
		this.publishState()
	}

	actionSucceeded(): void {
		if (!this.lastError) return
		this.lastError = null
		clearTimeout(this.failureTimer)
		this.publishState()
	}

	/** Put everything the module knows onto its variables and feedbacks. */
	private publishState(): void {
		const status = this.broadcastStatus
		this.setVariableValues({
			live: this.broadcastLive,
			starting: this.starting,
			status_text: this.broadcastLive ? 'LIVE' : this.starting ? 'STARTING' : 'OFFLINE',
			language: status?.options.language ?? '',
			translations: status?.options.translations.join(', ') ?? '',
			session_id: status?.sessionId ?? '',
			started_at: status ? new Date(status.startedAt).toLocaleTimeString() : '',
			last_error: this.lastError?.message ?? '',
			last_error_code: this.lastError?.code ?? '',
		})
		this.checkFeedbacks()
	}

	/** Fetch the language lists and rebuild what shows them. */
	async loadLanguages(): Promise<void> {
		const [input, output] = await Promise.allSettled([
			getLanguagesFromAPI(LanguageType.INPUT),
			getLanguagesFromAPI(LanguageType.OUTPUT),
		])
		if (input.status === 'fulfilled') this.inputLanguages = input.value
		if (output.status === 'fulfilled') this.outputLanguages = output.value
		for (const result of [input, output]) {
			if (result.status === 'rejected') {
				this.log('error', `Failed to fetch languages from API: ${result.reason}`)
			}
		}
		this.updateActions() // export actions
		this.updatePresetDefintions() // export presets
		this.log(
			'debug',
			`Loaded ${this.inputLanguages.length} spoken and ${this.outputLanguages.length} translation languages`,
		)
	}

	// Return config fields for web config
	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	updateActions(): void {
		UpdateActions(this)
	}

	updateFeedbacks(): void {
		UpdateFeedbacks(this)
	}

	updateVariableDefinitions(): void {
		UpdateVariableDefinitions(this)
	}

	updatePresetDefintions(): void {
		UpdatePresets(this)
	}
}

runEntrypoint(ModuleInstance, UpgradeScripts)
