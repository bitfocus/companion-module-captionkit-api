import {
	InstanceBase,
	runEntrypoint,
	InstanceStatus,
	type SomeCompanionConfigField,
	type DropdownChoice,
} from '@companion-module/base'
import { GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { API_BASE, DEFAULT_ROOM, FAILURE_SHOW_MS } from './constants.js'
import { UpdateVariableDefinitions, variableValues } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions } from './actions.js'
import { UpdateFeedbacks } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { sceneOfRoom } from './scene.js'
import { getLanguagesFromAPI } from './languages.js'
import { isRoom, type BroadcastStatus, type Room, type RoomSettings } from './api.js'
import { RoomSocket } from './room.js'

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
	inputLanguages: DropdownChoice[] = [] // Spoken languages fetched from the API, for dropdowns
	outputLanguages: DropdownChoice[] = [] // Translation languages fetched from the API, for dropdowns
	audioLanguages: DropdownChoice[] = [] // The translation languages that can also be spoken
	lastError: ActionFailure | null = null // The last action that failed, until one succeeds
	private currentRoom: Room | null = null // The room as last heard, null until it has been
	private connected = false // Whether the room socket is delivering changes as they happen
	private roomSnapshot = '' // Change-detection key so heartbeats only update variables/feedbacks when something changed
	private sceneSnapshot = 'null' // The room's languages as the scene preset last showed them
	private startsPending = 0 // Starts this module has sent that CaptionKit hasn't answered yet
	private failureTimer: ReturnType<typeof setTimeout> | undefined
	private roomSocket: RoomSocket | undefined

	constructor(internal: unknown) {
		super(internal)
	}

	/** The room this connection controls and watches. */
	get room(): string {
		return this.config.room?.trim() || DEFAULT_ROOM
	}

	/** Whether a broadcast is running in the room. */
	get broadcastLive(): boolean {
		return this.currentRoom?.live ?? false
	}

	/** The running broadcast, null when the room is offline. */
	get broadcastStatus(): BroadcastStatus | null {
		return this.currentRoom?.status ?? null
	}

	/** The room's saved settings as last heard, null when there are none (or nothing has been heard). */
	get settings(): RoomSettings | null {
		return this.currentRoom?.settings ?? null
	}

	/**
	 * The room's settings, when they can be trusted to be how the room is
	 * right now: the room socket is up, so any change has been pushed here.
	 * Undefined otherwise, and whoever needs them has to ask the API.
	 */
	get liveSettings(): RoomSettings | null | undefined {
		return this.connected && this.currentRoom ? this.currentRoom.settings : undefined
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

		this.watchRoom()

		// Not awaited: the languages only fill in dropdowns, and
		// shouldn't hold up (or fail) the connection.
		void this.loadLanguages()
	}

	// When module gets deleted
	async destroy(): Promise<void> {
		this.roomSocket?.stop()
		this.roomSocket = undefined
		clearTimeout(this.failureTimer)
		this.log('debug', 'destroy')
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets): Promise<void> {
		this.config = config
		this.secrets = secrets
		this.watchRoom()
		// The languages are read with the key, which may be new.
		void this.loadLanguages()
	}

	/** (Re)open the room socket with the current key and room. */
	watchRoom(): void {
		this.roomSocket?.stop()
		this.roomSocket = undefined

		// Whatever was showing belongs to the key and room there were before.
		this.connected = false
		if (this.currentRoom) {
			this.currentRoom = null
			this.roomSnapshot = ''
			this.publishState()
		}

		if (!this.secrets.key) {
			this.updateStatus(InstanceStatus.BadConfig, 'Missing API key')
			return
		}

		this.roomSocket = new RoomSocket({
			key: this.secrets.key,
			room: this.room,
			apiBase: this.apiBase,
			onRoom: (room) => this.setRoom(room),
			onConnection: (status, message) => {
				// Only a working socket pushes changes; anything else is a
				// room that was read once and may have changed since.
				this.connected = status === InstanceStatus.Ok
				this.updateStatus(status, message)
			},
			log: (level, message) => this.log(level, message),
		})
		this.roomSocket.start()
	}

	/** Take the room (its settings, name and status) as the room socket heard it. */
	setRoom(room: Room): void {
		this.currentRoom = room

		// lastSeen ticks on every heartbeat, so compare only the fields that drive
		// variables/feedbacks to avoid re-rendering buttons every 30 seconds.
		const status = room.status
		const snapshot = JSON.stringify({
			live: room.live,
			sessionId: status?.sessionId,
			startedAt: status?.startedAt,
			options: status?.options,
			name: room.name,
			settings: room.settings,
		})
		if (snapshot === this.roomSnapshot) return
		this.roomSnapshot = snapshot
		this.publishState()
	}

	/**
	 * An action was answered. Changes to a room's settings are answered with
	 * the room, which is taken straight away rather than waiting for the
	 * socket to say the same: a button pressed twice in a row then goes by
	 * what the first press did. Whether the room is live stays the socket's
	 * to say.
	 */
	roomAnswered(answer: unknown): void {
		if (!isRoom(answer)) return
		const current = this.currentRoom
		// An answer about the room there was before a change of settings.
		if (current && current.id !== answer.id) return
		this.setRoom({ ...answer, live: current?.live ?? false, status: current?.status ?? null })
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
		this.setVariableValues(
			variableValues({ room: this.currentRoom, starting: this.starting, lastError: this.lastError }),
		)
		this.checkFeedbacks()

		// The scene preset is the room's languages as they are now.
		const scene = JSON.stringify(sceneOfRoom(this.settings))
		if (scene !== this.sceneSnapshot) {
			this.sceneSnapshot = scene
			this.updatePresetDefintions()
		}
	}

	/** Fetch the language lists and rebuild what shows them. */
	async loadLanguages(): Promise<void> {
		// Without a key there is nothing to ask with; the connection says so.
		if (!this.secrets.key) return
		try {
			const languages = await getLanguagesFromAPI(this.secrets.key, this.apiBase)
			this.inputLanguages = languages.input
			this.outputLanguages = languages.output
			this.audioLanguages = languages.audio
		} catch (error) {
			// What was loaded before stays; buttons keep the codes they were given.
			this.log('error', `Failed to fetch languages from API: ${error instanceof Error ? error.message : String(error)}`)
			return
		}
		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks
		this.log(
			'debug',
			`Loaded ${this.inputLanguages.length} spoken and ${this.outputLanguages.length} translation languages (${this.audioLanguages.length} with audio)`,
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
