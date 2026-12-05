// ESLint flat config. Run from the repository root with `npm run lint`
// (this file is passed with --config, so paths below are relative to the repo root).
//
// Deliberately lenient: errors are for real problems (rules-of-hooks, undefined
// names, unreachable or broken code). Style-ish and noisy rules are warnings
// or off, so the first lint run does not demand a mass rewrite.
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    // t3-*/ are other agents' worktrees that live inside the repo folder; never lint them.
    ignores: ['**/node_modules/', 'out/', 'dist/', 'release/', '.tools/', 't3-*/', 'sample-data/', 'docs/', 'build/']
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module'
    },
    rules: {
      // TypeScript already checks these (and understands types, unlike ESLint).
      'no-undef': 'off',
      'no-redeclare': 'off',
      'no-unused-vars': 'off',

      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-require-imports': 'off',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-control-regex': 'warn',
      'no-useless-escape': 'warn',
      'no-useless-assignment': 'warn',
      'no-case-declarations': 'warn',
      'preserve-caught-error': 'off',
      'prefer-const': 'warn'
    }
  },
  {
    // Renderer (browser) code.
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  },
  {
    // Main process, preload, shared code, build config and the Node scripts.
    files: ['src/main/**', 'src/preload/**', 'src/shared/**', 'scripts/**', 'electron.vite.config.ts', 'tools/**'],
    languageOptions: { globals: { ...globals.node } }
  },
  {
    // `.cjs` scripts are CommonJS.
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } }
  }
)
