import type { DropdownChoice } from '@companion-module/base'
import { apiRequest } from './api.js'

/** A language as GET /v3/languages lists it: the fields the module reads. */
interface ApiLanguage {
	code: string
	name: string
	/** Can be a room's transcription language. */
	transcription: boolean
	/** Can be translated into. */
	translation: boolean
	/** Can be a translation that is also spoken. */
	audio: boolean
}

/** CaptionKit's languages as dropdown choices, by what each can be used for. */
export interface LanguageChoices {
	/** Spoken languages: what a room can transcribe. */
	input: DropdownChoice[]
	/** Translation languages. */
	output: DropdownChoice[]
	/** The translation languages that can also be spoken aloud. */
	audio: DropdownChoice[]
}

/** Fetch CaptionKit's languages. Rejects when the API refuses or can't be reached. */
export async function getLanguagesFromAPI(key: string, apiBase?: string): Promise<LanguageChoices> {
	const { data } = await apiRequest<{ data: ApiLanguage[] }>(key, { method: 'GET', path: '/languages' }, apiBase)
	const choices = (flag: 'transcription' | 'translation' | 'audio'): DropdownChoice[] =>
		data.filter((language) => language[flag]).map(({ code, name }) => ({ id: code, label: name }))
	return { input: choices('transcription'), output: choices('translation'), audio: choices('audio') }
}
