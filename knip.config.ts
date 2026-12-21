import { defineConfig } from 'knip/config';

export default defineConfig({
  workspaces: {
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
