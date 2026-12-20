import { defineConfig } from 'knip/config';

export default defineConfig({
  workspaces: {
    '.': {
      entry: ['.pi/extensions/*.ts'],
      ignoreDependencies: [
        '@earendil-works/pi-schema',
        '@earendil-works/pi-tui',
      ],
    },
    lib: {
      includeEntryExports: true,
      includeSubpathExports: true,
    },
  },
});
