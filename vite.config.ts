import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

const piPackage = 'node_modules/@earendil-works/pi-coding-agent';
const pi = `${piPackage}/dist`;
const piRequire = createRequire(join(realpathSync(piPackage), 'package.json'));

export default defineConfig({
  staged: {
    '*': 'vp check --fix',
    '*.nix': 'nixfmt',
  },
  run: {
    tasks: {
      build: 'vp pack',
      test: {
        command: 'vp test run --coverage',
        dependsOn: ['build'],
        cache: false,
      },
      focus: {
        command: 'vp test run',
        dependsOn: ['build'],
        cache: false,
      },
      unit: {
        command: [
          'vp test run',
          "--exclude 'tests/cli.test.ts'",
          "--exclude 'tests/bundled-skills.test.ts'",
          "--exclude 'tests/checkpoints/changes.test.ts'",
          "--exclude 'tests/prompt-cache.test.ts'",
          "--exclude 'tests/prompt-size.test.ts'",
          "--exclude 'tests/sandbox/macos-*.test.ts'",
          "--exclude 'tests/sandbox/worker.test.ts'",
          "--exclude 'tests/subagents/cli.test.ts'",
          "--exclude 'tests/telemetry/cli.test.ts'",
          "--exclude 'tests/workflows.test.ts'",
        ].join(' '),
        cache: false,
      },
      check: 'vp check && node scripts/update-options.ts --check',
      knip: 'knip',
      validate: 'vp run check && vp run knip && vp run test',
    },
  },
  test: {
    include: [
      'tests/**/*.test.ts',
      'lib/tests/**/*.test.ts',
      'telemetry/tests/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['extensions/**/*.ts', 'lib/**/*.ts', 'telemetry/src/**/*.ts'],
      reporter: ['text'],
    },
  },
  pack: [
    {
      entry: { cli: 'cli.ts' },
      deps: {
        onlyBundle: [/^@opentelemetry\//u],
        resolveDepSubpath: true,
      },
      copy: [
        {
          from: 'skills/*/**/*',
          rename: (_name, _extension, path) => relative('skills', path),
          to: 'dist/skills',
        },
        { from: 'prompts/*.md', to: 'dist/prompts' },
        { from: 'package.json', to: 'dist/pi' },
        {
          from: `${piPackage}/{README.md,CHANGELOG.md,docs/**/*,examples/**/*}`,
          rename: (_name, _extension, path) => relative(piPackage, path),
          to: 'dist/pi',
        },
        { from: 'agents/*.md', to: 'dist/roles' },
        {
          from: `${pi}/modes/interactive/theme/*.json`,
          to: 'dist/pi/dist/modes/interactive/theme',
        },
        {
          from: `${pi}/modes/interactive/assets/*.png`,
          to: 'dist/pi/dist/modes/interactive/assets',
        },
        {
          from: [`${pi}/core/export-html/template.{html,css,js}`],
          to: 'dist/pi/dist/core/export-html',
        },
        {
          from: `${pi}/core/export-html/vendor/*.js`,
          to: 'dist/pi/dist/core/export-html/vendor',
        },
      ],
    },
    {
      entry: { 'sandbox-worker': 'extensions/sandbox/worker/main.ts' },
      deps: { alwaysBundle: [/^(?!node:)/u], onlyBundle: false },
      treeshake: {
        moduleSideEffects: [{ test: /@earendil-works/u, sideEffects: false }],
      },
      shims: true,
      copy: [
        {
          from: piRequire.resolve(
            '@silvia-odwyer/photon-node/photon_rs_bg.wasm',
          ),
          to: 'dist',
        },
      ],
    },
  ],
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [
      ...cloudflare.ignorePatterns,
      'dist/**',
      '.claude/worktrees/**',
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {
    ignorePatterns: [
      'dist/**',
      '.claude/worktrees/**',
      'pnpm-lock.yaml',
      'nix/extension-options.json',
      '.agents/prompts/**',
      'prompts/**',
    ],
    printWidth: 80,
    semi: true,
    singleQuote: true,
    trailingComma: 'all',
    sortPackageJson: true,
  },
});
