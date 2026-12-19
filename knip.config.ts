import { defineConfig } from 'knip/config';

export default defineConfig({
  entry: ['.pi/extensions/*.ts'],
  ignoreDependencies: ['@earendil-works/pi-schema', '@earendil-works/pi-tui'],
});
