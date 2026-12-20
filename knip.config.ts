import { defineConfig } from 'knip/config';

export default defineConfig({
  workspaces: {
    '.': {
      ignoreDependencies: ['@earendil-works/pi-schema'],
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
