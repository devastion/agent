import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

const piPackage = 'node_modules/@earendil-works/pi-coding-agent';
const pi = `${piPackage}/dist`;
// Pi's own dependencies are only resolvable from its real location.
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
        // Results depend on PATH, local ports and Seatbelt.
        cache: false,
      },
      check: 'vp check',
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
      include: [
        'extensions/**/*.ts',
        'lib/src/**/*.ts',
        'telemetry/src/**/*.ts',
      ],
      reporter: ['text'],
    },
  },
  pack: [
    {
      entry: { cli: 'cli.ts' },
      deps: {
        // The private telemetry workspace ships inside the CLI.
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
      // Each sandboxed file operation starts this worker, and loading all of pi
      // takes most of that time. Bundle only the parts of pi that it uses.
      entry: { 'sandbox-worker': 'extensions/sandbox/worker.ts' },
      deps: { alwaysBundle: [/^(?!node:)/u], onlyBundle: false },
      treeshake: {
        moduleSideEffects: [{ test: /@earendil-works/u, sideEffects: false }],
      },
      // Photon finds its WebAssembly file through `__dirname`.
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
    ignorePatterns: [...cloudflare.ignorePatterns, 'dist/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {
    ignorePatterns: [
      'dist/**',
      'pnpm-lock.yaml',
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
