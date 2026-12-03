import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
export default tseslint.config(
 { ignores: ['node_modules/**','dist/**','test-results/**','playwright-report/**','backups/**','backend-ci/**'] },
 eslint.configs.recommended, ...tseslint.configs.recommended,
 { files: ['**/*.ts','**/*.tsx'], rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } },
 { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } }
);
