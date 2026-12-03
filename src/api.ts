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

/** The path of a room's status: a plain GET, or the status socket. */
export const statusPath = (room: string): string => roomPath(room, '/status')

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

/** A room as the API answers with it: the fields the module reads. */
export interface Room {
	id: string
	slug: string
	name: string | null
	settings: {
		visible?: boolean
		pending?: boolean
		language?: string
		translations?: string[]
		audioTranslations?: string[]
	} | null
	live: boolean
}

/** The v3 request that reads a room, settings included. */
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
