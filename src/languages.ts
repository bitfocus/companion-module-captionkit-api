import type { DropdownChoice } from '@companion-module/base'
import { LANGUAGES_BASE } from './constants.js'

export enum LanguageType {
	INPUT = 'input',
	OUTPUT = 'output',
}

/** CaptionKit's languages of one kind, as dropdown choices. Rejects when they can't be fetched. */
export async function getLanguagesFromAPI(type: LanguageType): Promise<DropdownChoice[]> {
	const response = await fetch(`${LANGUAGES_BASE}/${type}`, { signal: AbortSignal.timeout(10_000) })
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`)
	}
	const json = (await response.json()) as Record<string, string>
	return Object.entries(json).map(([id, label]) => ({ id, label }))
}
