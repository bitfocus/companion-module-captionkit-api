import type {
	CompanionInputFieldDropdown,
	CompanionInputFieldMultiDropdown,
	CompanionOptionValues,
	DropdownChoice,
} from '@companion-module/base'
import type { LanguageScene, RoomSettings } from './api.js'

// A language scene is the languages a room is set up with for one kind of
// service: what is spoken, what it is translated into, and which of those are
// also spoken aloud. One action sets a scene and one feedback shows it, and
// both describe it with the same fields.

// The transcription language choice that leaves it out of the scene.
const ANY_LANGUAGE = 'keep'

/**
 * The fields that describe a scene. `anyLanguage` labels the choice that
 * leaves the transcription language out. Only languages with a voice are
 * offered as spoken audio.
 */
export function sceneFields(
	languages: { input: DropdownChoice[]; output: DropdownChoice[]; audio: DropdownChoice[] },
	anyLanguage: string,
): (CompanionInputFieldDropdown | CompanionInputFieldMultiDropdown)[] {
	return [
		{
			id: 'language',
			type: 'dropdown',
			label: 'Transcription language',
			choices: [{ id: ANY_LANGUAGE, label: anyLanguage }, ...languages.input],
			default: ANY_LANGUAGE,
		},
		{
			id: 'translations',
			type: 'multidropdown',
			label: 'Translation languages',
			choices: languages.output,
			default: [],
		},
		{
			id: 'audio',
			type: 'multidropdown',
			label: 'Spoken audio',
			tooltip: 'Translations that are also spoken. Each one is translated too, whether or not it is in the list above.',
			choices: languages.audio,
			default: [],
		},
	]
}

/** The language choices a scene's fields offer, from the module instance. */
export function sceneLanguages(self: {
	inputLanguages: DropdownChoice[]
	outputLanguages: DropdownChoice[]
	audioLanguages: DropdownChoice[]
}): { input: DropdownChoice[]; output: DropdownChoice[]; audio: DropdownChoice[] } {
	return { input: self.inputLanguages, output: self.outputLanguages, audio: self.audioLanguages }
}

const list = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.map(String))] : [])

/** The scene a button's fields describe. A spoken language is always translated to as well. */
export function sceneFromOptions(options: CompanionOptionValues): LanguageScene {
	const language = String(options.language ?? ANY_LANGUAGE)
	const audioTranslations = list(options.audio)
	return {
		...(language === ANY_LANGUAGE ? {} : { language }),
		translations: [...new Set([...list(options.translations), ...audioTranslations])],
		audioTranslations,
	}
}

/** A scene as a button's fields, for presets. */
export function sceneOptions(scene: LanguageScene): CompanionOptionValues {
	return {
		language: scene.language ?? ANY_LANGUAGE,
		translations: scene.translations,
		audio: scene.audioTranslations,
	}
}

/** The scene a room is set to, null when its settings haven't been heard. */
export function sceneOfRoom(settings: RoomSettings | null): LanguageScene | null {
	if (!settings) return null
	return {
		...(settings.language === undefined ? {} : { language: settings.language }),
		translations: settings.translations ?? [],
		audioTranslations: settings.audioTranslations ?? [],
	}
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((item) => b.includes(item))

/** Whether a room is set to exactly this scene. A scene without a transcription language matches any. */
export function sceneIsActive(scene: LanguageScene, settings: RoomSettings | null): boolean {
	const room = sceneOfRoom(settings)
	if (!room) return false
	return (
		(scene.language === undefined || scene.language === room.language) &&
		sameSet(scene.translations, room.translations) &&
		sameSet(scene.audioTranslations, room.audioTranslations)
	)
}
