import { defineConfig } from 'knip/config';

export default defineConfig({
  workspaces: {
    '.': {
      entry: ['scripts/update-options.ts', 'skills/*/scripts/*.mjs'],
    },
    lib: {
      includeEntryExports: true,
      includeSubpathExports: true,
    },
    telemetry: {
      entry: ['tests/**/*.test.ts'],
      includeEntryExports: true,
    },
  },
});
