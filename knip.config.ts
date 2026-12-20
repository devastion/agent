import { defineConfig } from 'knip/config';

export default defineConfig({
  ignoreBinaries: ['nvim'],
  workspaces: {
    '.': {
      entry: ['.pi/extensions/*.ts'],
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
