#!/usr/bin/env node
import { join } from 'node:path';

process.env['PI_PACKAGE_DIR'] = join(import.meta.dirname, '..');
process.env['PI_SKIP_VERSION_CHECK'] ??= '1';

const { main } = await import('@earendil-works/pi-coding-agent');
const { extensions } = await import('./extensions/index.ts');

const setup: unknown = await import(
  new URL(
    './cli/setup.js',
    import.meta.resolve('@earendil-works/pi-coding-agent'),
  ).href
);
if (!hasSetupCli(setup)) {
  throw new Error('pi no longer exports setupCli; review cli.ts');
}

setup.setupCli();
await main(process.argv.slice(2), { extensionFactories: extensions });

function hasSetupCli(module: unknown): module is { setupCli: () => void } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'setupCli' in module &&
    typeof module.setupCli === 'function'
  );
}
