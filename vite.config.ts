import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

const pi = 'node_modules/@earendil-works/pi-coding-agent/dist';

export default defineConfig({
  staged: {
    '*': 'vp check --fix',
  },
  run: {
    tasks: {
      build: 'vp pack',
      test: {
        command: 'vp test run --coverage',
        dependsOn: ['build'],
      },
      check: 'vp check',
      knip: 'knip',
    },
  },
  test: {
    include: [
      'tests/**/*.test.ts',
      '.pi/tests/**/*.test.ts',
      'lib/tests/**/*.test.ts',
      'telemetry/tests/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      include: [
        'extensions/**/*.ts',
        '.pi/extensions/**/*.ts',
        'lib/**/*.ts',
        'telemetry/src/**/*.ts',
      ],
      reporter: ['text'],
    },
  },
  pack: {
    entry: {
      cli: 'cli.ts',
      'sandbox-worker': 'extensions/sandbox/worker.ts',
    },
    deps: {
      resolveDepSubpath: true,
    },
    copy: [
      {
        from: `${pi}/modes/interactive/theme/*.json`,
        to: 'dist/modes/interactive/theme',
      },
      {
        from: `${pi}/modes/interactive/assets/*.png`,
        to: 'dist/modes/interactive/assets',
      },
      {
        from: [`${pi}/core/export-html/template.{html,css,js}`],
        to: 'dist/core/export-html',
      },
      {
        from: `${pi}/core/export-html/vendor/*.js`,
        to: 'dist/core/export-html/vendor',
      },
    ],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, 'dist/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {
    ignorePatterns: ['dist/**', 'pnpm-lock.yaml', '.pi/prompts/**'],
    printWidth: 80,
    semi: true,
    singleQuote: true,
    trailingComma: 'all',
    sortPackageJson: true,
  },
});
