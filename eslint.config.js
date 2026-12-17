import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  { ignores: ['node_modules/**', 'data/**', 'coverage/**', '.eslintcache'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      // 统一走 src/logger.js，禁止裸 console（避免绕过脱敏）
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
      'no-var': 'error',
      'object-shorthand': ['error', 'always'],
      'no-throw-literal': 'error',
    },
  },
  {
    // 命令行自检脚本直接面向人，允许 console
    files: ['scripts/**/*.js'],
    rules: { 'no-console': 'off' },
  },
  prettier,
];
