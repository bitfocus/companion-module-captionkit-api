import { generateEslintConfig } from '@companion-module/tools/eslint/config.mjs'

const baseConfig = await generateEslintConfig({
	enableTypescript: true,
})

export default [
	...baseConfig,
	{
		// Tests aren't part of the packaged module, so they may import the
		// build output and dev dependencies.
		files: ['test/**/*.js'],
		rules: {
			'n/no-unpublished-import': 'off',
		},
	},
]
