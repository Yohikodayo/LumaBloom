import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', '.angular/**', '.npm/**', '.cache/**', 'release/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', URL: 'readonly', fetch: 'readonly', AbortSignal: 'readonly', AbortController: 'readonly' } } },
  { files: ['src/engine/**/*.ts', 'shared/**/*.ts'], rules: {
    'no-restricted-imports': ['error', { patterns: ['node:*', 'electron', '@angular/*'] }]
  } }
);
