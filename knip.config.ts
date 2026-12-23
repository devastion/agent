import { defineConfig } from 'knip/config';

export default defineConfig({
  workspaces: {
    '.': {
      entry: ['skills/*/scripts/*.mjs'],
    },
    lib: {
      includeEntryExports: true,
      includeSubpathExports: true,
    },
    telemetry: {
      includeEntryExports: true,
    },
  },
});
