import { API_BASE } from './constants.js'

// How long to wait for an answer. A start is held by the API until the
// dashboard says it is recording, which can take about 25 seconds.
const REQUEST_TIMEOUT_MS = 10_000
const START_TIMEOUT_MS = 35_000

/** An error the API answered with: `code` is stable, `message` is for people. */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message)
		this.name = 'ApiError'
	}

	/** The key was refused, as opposed to the request. */
	get isAuthFailure(): boolean {
		return this.status === 401 || this.status === 403
	}
}

export interface ApiRequest {
	method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
	/** What follows /v3. */
	path: string
	body?: Record<string, unknown>
	timeoutMs?: number
}

const roomPath = (room: string, rest: string) => `/rooms/${encodeURIComponent(room)}${rest}`

const settings = (room: string, body: Record<string, unknown>): ApiRequest => ({
	method: 'PATCH',
	path: roomPath(room, '/settings'),
	body,
})

/**
 * The v3 request that does what one of the module's signals asks, or null for
 * a signal the module doesn't know.
 */
export function signalRequest(signal: string, room: string): ApiRequest | null {
	switch (signal) {
		case 'captions:stream:start':
			return { method: 'POST', path: roomPath(room, '/start'), timeoutMs: START_TIMEOUT_MS }
		case 'captions:stream:stop':
			return { method: 'POST', path: roomPath(room, '/stop'), body: { by: 'Companion' } }
		case 'captions:stream:clear':
			return { method: 'POST', path: roomPath(room, '/clear') }
		case 'captions:pending:on':
			return settings(room, { pending: true })
		case 'captions:pending:off':
			return settings(room, { pending: false })
		case 'captions:visibility:show':
			return settings(room, { visible: true })
		case 'captions:visibility:hide':
			return settings(room, { visible: false })
		default:
			return null
	}
}

// Mirrors BroadcastStatusPayload from the CaptionKit API: the broadcast
// running in a room. A running broadcast keeps the languages it started with.
export interface BroadcastStatus {
	live: boolean
	sessionId: string
	accountId: string
	profileId: string | null
	startedAt: number
	lastSeen: number
	options: {
		language: string
		translations: string[]
		interimResults: boolean
		profanityFilter: boolean
		tts?: boolean
		audioTranslations?: string[]
		spokenAudio?: boolean
	}
}

/** A room's saved settings: the ones the module reads. They apply from the next broadcast. */
export interface RoomSettings {
	visible?: boolean
	pending?: boolean
	language?: string
	translations?: string[]
	audioTranslations?: string[]
}

/**
 * A room as the API answers with it, and as every room socket message
 * carries it. The server judges `live` itself, and `status` is null whenever
 * the room is offline.
 */
export interface Room {
	id: string
	slug: string
	name: string | null
	/** Null when the room has no valid settings saved yet. */
	settings: RoomSettings | null
	live: boolean
	status: BroadcastStatus | null
}

/** Whether an answer from the API is a room (settings changes answer with one). */
export function isRoom(answer: unknown): answer is Room {
	const room = answer as Partial<Room> | null
	return !!room && typeof room === 'object' && typeof room.slug === 'string' && 'settings' in room
}

/** The v3 request that reads a room, settings included. As a WebSocket, the room socket. */
export function roomRequest(room: string): ApiRequest {
	return { method: 'GET', path: roomPath(room, '') }
}

/**
 * The v3 request that adds a translation language to a room. `audio` also
 * turns its spoken audio on or off; left out, the audio stays as it is.
 */
export function addTranslationRequest(room: string, language: string, audio?: boolean): ApiRequest {
	return {
		method: 'PUT',
		path: roomPath(room, `/translations/${encodeURIComponent(language)}`),
		...(audio === undefined ? {} : { body: { audio } }),
	}
}

/** The v3 request that removes a translation language, and its audio, from a room. */
export function removeTranslationRequest(room: string, language: string): ApiRequest {
	return { method: 'DELETE', path: roomPath(room, `/translations/${encodeURIComponent(language)}`) }
}

/** The v3 request that sets a room's spoken language. */
export function languageRequest(room: string, language: string): ApiRequest {
	return settings(room, { language })
}

/** All of a room's languages, set together. Every spoken language has to be one of the translations. */
export interface LanguageScene {
	/** The transcription language; left out, the room's stays as it is. */
	language?: string
	translations: string[]
	audioTranslations: string[]
}

/** The v3 request that sets all of a room's languages at once. The two lists replace the room's own. */
export function languagesRequest(room: string, scene: LanguageScene): ApiRequest {
	return settings(room, {
		...(scene.language === undefined ? {} : { language: scene.language }),
		translations: scene.translations,
		audioTranslations: scene.audioTranslations,
	})
}

/**
 * Send one request to API v3 as the account the key belongs to. Resolves with
 * the answer's JSON; rejects with an ApiError when the API refuses, or with
 * the fetch error when it can't be reached.
 */
export async function apiRequest<T = unknown>(key: string, request: ApiRequest, apiBase = API_BASE): Promise<T> {
	const response = await fetch(`${apiBase}${request.path}`, {
		method: request.method,
		headers: {
			Authorization: `Bearer ${key}`,
			...(request.body ? { 'Content-Type': 'application/json' } : {}),
		},
		body: request.body ? JSON.stringify(request.body) : undefined,
		signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
	})

	const answer = (await response.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null
	if (!response.ok) {
		const code = answer?.error?.code
		const message = answer?.error?.message
		throw new ApiError(
			response.status,
			typeof code === 'string' ? code : 'unknown',
			typeof message === 'string' ? message : `The API answered HTTP ${response.status}`,
		)
	}
	return answer as T
}
