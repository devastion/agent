#!/usr/bin/env node
import { join } from 'node:path';

process.env['PI_PACKAGE_DIR'] = join(import.meta.dirname, 'pi');
process.env['PI_SKIP_VERSION_CHECK'] ??= '1';

const { getAgentDir, main } = await import('@earendil-works/pi-coding-agent');
const { bundledExtensions, readExtensionConfig } =
  await import('./extensions/index.ts');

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
const args = process.argv.slice(2);
const extensionConfig = readExtensionConfig(
  process.env['AGENT_BUNDLED_EXTENSIONS'],
);
const policyPath = process.env['AGENT_SANDBOX_POLICY'];
if (policyPath === undefined) {
  await main(args, { extensionFactories: bundledExtensions(extensionConfig) });
} else {
  const { sandboxArguments } =
    await import('./extensions/sandbox/arguments.ts');
  const { createSandbox } = await import('./extensions/sandbox/runtime.ts');
  const workspace = process.cwd();
  try {
    const options = sandboxArguments(args, workspace, getAgentDir());
    const sandbox = await createSandbox(
      policyPath,
      workspace,
      join(import.meta.dirname, 'sandbox-worker.mjs'),
      options.agentDir,
    );
    process.env['PI_OFFLINE'] = '1';
    process.env['TMPDIR'] = sandbox.temporary;
    await main(options.args, {
      extensionFactories: bundledExtensions(extensionConfig, sandbox),
    });
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

function hasSetupCli(module: unknown): module is { setupCli: () => void } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'setupCli' in module &&
    typeof module.setupCli === 'function'
  );
}
