/* global __dirname */
const { FlatCompat } = require('@eslint/eslintrc');

const compat = new FlatCompat({
  baseDirectory: __dirname,
  resolvePluginsRelativeTo: __dirname,
});

const SAFE_TX_SYNTAX_RULES = [
  {
    selector: "CallExpression[callee.name='safeTransaction'] > ArrowFunctionExpression[async=true]",
    message: 'ASYNC_TX_CALLBACK: transaction callback must not be async',
  },
  {
    selector: "CallExpression[callee.name='safeTransaction'] > FunctionExpression[async=true]",
    message: 'ASYNC_TX_CALLBACK: transaction callback must not be async',
  },
  {
    selector: "CallExpression[callee.name='safeTransaction'] AwaitExpression",
    message: 'ASYNC_TX_CALLBACK: no await inside a transaction callback',
  },
];

module.exports = [
  // 1. Global Ignores for Native, Metro, and Generated Drizzle Artifacts
  {
    ignores: [
      'node_modules/',
      '.expo/',
      'dist/',
      'build/',
      'android/',
      'ios/',
      'drizzle/',
      'coverage/',
      '*.config.js',
    ],
  },

  // 2. Base Expo Config
  ...compat.extends('eslint-config-expo'),

  // 3. Global TypeScript & React Overrides
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',

      // Silence stylistic and unused variable warnings in builds
      '@typescript-eslint/no-unused-vars': 'off',
      'import/first': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'react/display-name': 'off',
      '@typescript-eslint/array-type': 'off',
      'react-hooks/exhaustive-deps': 'off',
    },
  },

  // 4. Constitutional Architectural Boundaries (G65 & G67)
  {
    files: ['app/**/*.tsx', 'app/**/*.ts', 'screens/**/*.tsx', 'components/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@/db',
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: UI screens and components must never touch the database directly. Use the repository or service layer instead (G65).',
            },
            {
              name: '@/db/client',
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: UI screens and components must never touch the database directly. Use the repository or service layer instead (G65).',
            },
            {
              name: '@/db/schema',
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: UI screens and components must never import schema directly. Use domain types instead (G65).',
            },
            {
              name: 'drizzle-orm',
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: Direct ORM queries in UI components are prohibited (G65).',
            },
            {
              name: 'expo-sqlite',
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: Direct SQLite access in UI components is prohibited (G65).',
            },
          ],
          patterns: [
            {
              group: ['**/db/*', '@/db/*', '**/db'],
              message:
                'PHASE 1 CONSTITUTIONAL VIOLATION: UI screens and components must never touch the database directly. Use the repository or service layer instead (G65).',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          // Matches String Literals, JSX Text nodes (<Text>₹</Text>), and Template Strings (`₹${x}`)
          selector: ':matches(Literal, JSXText, TemplateElement)[value=/(\\u20B9|₹|\\bINR\\b)/]',
          message:
            "CURRENCY_HARDCODE: Never hardcode ₹ or 'INR'. Use getCurrencySymbol() or formatRupees() from utils/currency.ts (G67).",
        },
      ],
    },
  },

  // 5. Synchronous Transaction Enforcement (FIX-V740-8 / FIX-P4-SYNC-1)
  {
    files: [
      'services/**/*.ts',
      'repositories/**/*.ts',
      'store/**/*.ts',
      'stores/**/*.ts',
      'utils/**/*.ts',
      'tasks/**/*.ts',
    ],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'db',
          property: 'transaction',
          message: 'Use safeTransaction() from @/db/safeTransaction (FIX-V740-8)',
        },
      ],
      'no-restricted-syntax': ['error', ...SAFE_TX_SYNTAX_RULES],
    },
  },

  // 6. Phase 4 Decimal.js Enforcement (ESLINT-DECIMAL v1.9)
  // Spreads SAFE_TX_SYNTAX_RULES so flat config does not overwrite Section 5.
  {
    files: [
      'services/phase4/refineryBatchService.ts',
      'services/phase4/meltBatchService.ts',
      'services/phase4/karigarFlowService.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SAFE_TX_SYNTAX_RULES,
        {
          selector: 'CallExpression[callee.object.name="Math"][callee.property.name="round"]',
          message:
            'DECIMAL_REQUIRED: Use decimal.js for purity math in Phase 4 services (ESLINT-DECIMAL).',
        },
      ],
    },
  },

  {
    files: ['db/safeTransaction.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
];
