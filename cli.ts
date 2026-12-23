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
const { createApprovalState } =
  await import('./extensions/sandbox/approval-state.ts');
const { resolveSandboxConfiguration } =
  await import('./extensions/sandbox/configuration.ts');
const { createSandbox } = await import('./extensions/sandbox/runtime.ts');
const workspace = process.cwd();
try {
  const configuration = resolveSandboxConfiguration(
    args,
    workspace,
    getAgentDir(),
    policyPath,
  );
  const approvalState = createApprovalState();
  if (
    !configuration.active ||
    configuration.policy === undefined ||
    policyPath === undefined
  ) {
    await main(configuration.args, {
      extensionFactories: bundledExtensions(
        extensionConfig,
        undefined,
        approvalState,
        configuration,
      ),
    });
  } else {
    const sandbox = await createSandbox(
      policyPath,
      workspace,
      join(import.meta.dirname, 'sandbox-worker.mjs'),
      configuration.agentDir,
      configuration.policy,
      approvalState,
    );
    process.env['PI_OFFLINE'] = '1';
    process.env['TMPDIR'] = sandbox.temporary;
    await main(configuration.args, {
      extensionFactories: bundledExtensions(
        extensionConfig,
        sandbox,
        approvalState,
        configuration,
      ),
    });
  }
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}

function hasSetupCli(module: unknown): module is { setupCli: () => void } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'setupCli' in module &&
    typeof module.setupCli === 'function'
  );
}
