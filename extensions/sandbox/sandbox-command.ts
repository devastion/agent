import { resolveToolPath } from '@devastion/lib/files';
import {
  isTrustedWorkspace,
  sessionSecretMask,
} from '@devastion/lib/permissions';
import { sanitizeTerminalText, confirmAction } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { SandboxConfiguration } from './configuration.ts';
import { accessReport } from './access.ts';
import type { SandboxRuntime } from './runtime.ts';
import { policyState } from './configuration.ts';
import {
  editableFields,
  emptyOverrides,
  mergePolicy,
  parseOverrides,
  saveOverrides,
} from './overrides.ts';
import type { EditableField, SandboxMode } from './overrides.ts';

const commands = [
  'status',
  'explain',
  'on',
  'off',
  'add',
  'remove',
  'list',
  'reset',
  'diff',
  'help',
] as const;
type Command = (typeof commands)[number];
const fieldLabels: Record<EditableField, string> = {
  extraReadPaths: 'Read-only path',
  deniedPaths: 'Denied path',
  allowedEnvironmentVariables: 'Allowed environment variable',
  redactEnvironmentVariables: 'Redacted environment variable',
};
const entries = editableFields.map(
  (field) => [fieldLabels[field], field] as const,
);

export function sandboxReport(
  configuration: SandboxConfiguration | undefined,
  kind: 'status' | 'list' | 'diff' | 'help',
) {
  if (kind === 'help') {
    return [
      '/sandbox status  Show active isolation and pending changes',
      '/sandbox explain <path>  Check read access inside the current sandbox',
      '/sandbox on|off  Request a mode change for the next launch',
      '/sandbox add|remove  Manage user-added policy entries',
      '/sandbox list|diff  Inspect effective entries and overrides',
      '/sandbox reset  Clear user policy overrides',
      '/sandbox help  Show this help',
      '',
      'YOLO changes eligible approval prompts only. It never changes sandbox isolation or policy denials.',
      'Mode and policy changes require a full restart.',
    ].join('\n');
  }
  const state = policyState(configuration);
  if (!configuration || !state) {
    return kind === 'status'
      ? `Sandbox: unavailable\nPlatform: ${process.platform}\nTools run with your full user permissions. No base policy is configured.`
      : 'No sandbox policy is configured.';
  }
  const { active, switchingAllowed, overrides } = configuration;
  const { basePolicy, policy, pending, nextActive, restart } = state;
  if (kind === 'status') {
    return [
      `Sandbox: ${active ? 'active' : `off, tools run with your full permissions (${process.platform})`}`,
      `Configured default: ${basePolicy.switchableDefault ?? 'mandatory on'}`,
      `Next launch: ${nextActive ? 'on' : 'off'}`,
      `Restart required: ${restart ? 'yes' : 'no'}`,
      `Mode switching: ${switchingAllowed ? 'allowed' : 'disabled'}`,
      `Configured network policy: ${policy.network}${active ? '' : ' (inactive)'}`,
      `Configured destructive-command policy: ${policy.destructiveCommands}${active ? '' : ' (inactive)'}`,
      `Repository protection: ${policy.protectRepository ? 'enabled' : 'disabled'}${active ? '' : ' (inactive)'}`,
      `Base policy: ${configuration.policyPath}`,
      `User overrides: ${configuration.overridesPath}`,
    ].join('\n');
  }
  if (kind === 'list') {
    return [
      `Active isolation: ${active ? 'on' : 'off'}; ${
        active
          ? `user rules ${pending ? 'await restart' : 'match the active policy'}.`
          : 'configured policy entries are inactive until isolation is enabled.'
      }`,
      ...entries.flatMap(([label, field]) => [
        `${label}:`,
        ...(policy[field].length === 0
          ? ['  (none)']
          : policy[field].map(
              (value) =>
                `  ${value} ${basePolicy[field].includes(value) ? '[base]' : '[user]'}`,
            )),
      ]),
    ].join('\n');
  }
  const differences = entries.flatMap(([label, field]) => {
    const added = overrides[field];
    return added.length
      ? [`${label}:`, ...added.map((value) => `  + ${value} [user]`)]
      : [];
  });
  if (overrides.mode !== null) {
    differences.push(`Mode: ${overrides.mode} [user]`);
  }
  return differences.length ? differences.join('\n') : 'No user overrides.';
}

function canEdit(
  ctx: ExtensionContext,
  configuration: SandboxConfiguration | undefined,
) {
  if (ctx.mode !== 'tui' || !ctx.hasUI) {
    ctx.ui.notify(
      'Sandbox changes require the interactive terminal.',
      'warning',
    );
    return false;
  }
  if (!ctx.isIdle()) {
    ctx.ui.notify(
      'Wait for the session to become idle before changing sandbox settings.',
      'warning',
    );
    return false;
  }
  if (!isTrustedWorkspace(ctx)) {
    ctx.ui.notify(
      'Sandbox changes require an explicitly trusted workspace.',
      'warning',
    );
    return false;
  }
  if (process.platform !== 'darwin') {
    ctx.ui.notify(
      `Sandbox isolation is unavailable on ${process.platform}.`,
      'warning',
    );
    return false;
  }
  if (!configuration?.basePolicy) {
    ctx.ui.notify('No base sandbox policy is configured.', 'warning');
    return false;
  }
  return true;
}

async function changeMode(
  configuration: SandboxConfiguration,
  mode: SandboxMode,
  ctx: ExtensionContext,
) {
  if (!configuration.switchingAllowed) {
    ctx.ui.notify(
      'Sandbox mode switching is disabled by the base configuration.',
      'warning',
    );
    return;
  }
  const desired =
    mode === configuration.basePolicy?.switchableDefault ? null : mode;
  if (configuration.overrides.mode === desired) {
    ctx.ui.notify(
      `Sandbox is already set to ${mode} on the next launch.`,
      'info',
    );
    return;
  }
  const message =
    mode === 'off'
      ? 'Disable sandbox on the next launch?\n\nTools will run with your full user permissions. Filesystem isolation, network restrictions and sandbox secret masking will no longer apply.\n\nThe current session will remain unchanged.'
      : 'Enable sandbox isolation on the next launch? The current session will remain unchanged.';
  if (
    !(await confirmAction(ctx, {
      title: `Set sandbox ${mode}?`,
      body: message,
      action: `Turn sandbox ${mode}`,
    }))
  ) {
    return;
  }
  if (!ctx.isIdle()) {
    return;
  }
  const next = { ...configuration.overrides, mode: desired };
  await saveOverrides(configuration.agentDir, next, configuration.overrides);
  configuration.overrides = next;
  ctx.ui.notify(`Sandbox will be ${mode} after a full restart.`, 'warning');
}

async function addEntry(
  configuration: SandboxConfiguration,
  ctx: ExtensionContext,
) {
  if (!configuration.policy) {
    return;
  }
  const label = await ctx.ui.select(
    'Add sandbox rule',
    entries.map(([name]) => name),
  );
  const selected = entries.find(([name]) => name === label);
  if (!selected) {
    return;
  }
  const [name, field] = selected;
  const value = await ctx.ui.input(
    `Add ${name.toLowerCase()}:`,
    field.includes('Paths') ? '/absolute/path' : 'VARIABLE_NAME',
  );
  if (!value) {
    return;
  }
  const baseEntries = configuration.basePolicy?.[field] ?? [];
  const userEntries = configuration.overrides[field];
  if (baseEntries.includes(value) || userEntries.includes(value)) {
    ctx.ui.notify('That policy entry already exists.', 'warning');
    return;
  }
  const proposed = parseOverrides({
    ...configuration.overrides,
    [field]: [...userEntries, value],
  });
  const basePolicy = configuration.basePolicy;
  if (!basePolicy) {
    return;
  }
  const policy = mergePolicy(basePolicy, proposed);
  if (!policy[field].includes(value)) {
    return;
  }
  if (
    !(await ctx.ui.confirm(
      'Confirm sandbox rule',
      `${name}\n${value}\n\nChanges apply after a full restart.`,
    ))
  ) {
    return;
  }
  if (!ctx.isIdle() || !isTrustedWorkspace(ctx)) {
    return;
  }
  await saveOverrides(
    configuration.agentDir,
    proposed,
    configuration.overrides,
  );
  configuration.overrides = proposed;
  ctx.ui.notify('Sandbox rule saved. Restart Agent to apply it.', 'info');
}

async function removeEntry(
  configuration: SandboxConfiguration,
  ctx: ExtensionContext,
) {
  const available = entries.filter(
    ([, field]) => configuration.overrides[field].length > 0,
  );
  if (available.length === 0) {
    ctx.ui.notify('No user-added sandbox rules to remove.', 'info');
    return;
  }
  const label = await ctx.ui.select(
    'Remove user-added sandbox rule',
    available.map(([name]) => name),
  );
  const category = available.find(([name]) => name === label);
  if (!category) {
    return;
  }
  const [name, field] = category;
  const value = await ctx.ui.select(
    `Remove ${name.toLowerCase()}`,
    configuration.overrides[field],
  );
  if (!value) {
    return;
  }
  if (!(await ctx.ui.confirm('Remove sandbox rule?', `${name}\n${value}`))) {
    return;
  }
  if (!ctx.isIdle() || !isTrustedWorkspace(ctx)) {
    return;
  }
  const next = {
    ...configuration.overrides,
    [field]: configuration.overrides[field].filter((entry) => entry !== value),
  };
  await saveOverrides(configuration.agentDir, next, configuration.overrides);
  configuration.overrides = next;
  ctx.ui.notify(
    'Sandbox rule removed. Restart Agent to apply the change.',
    'info',
  );
}

export function sandboxCommands(
  pi: ExtensionAPI,
  configuration?: SandboxConfiguration,
  sandbox?: SandboxRuntime,
) {
  pi.registerCommand('sandbox', {
    description:
      'Inspect and manage sandbox isolation and user policy overrides',
    getArgumentCompletions(prefix) {
      return commands
        .values()
        .filter((command) => command.startsWith(prefix))
        .map((value) => ({ value, label: value }))
        .toArray();
    },
    async handler(args, ctx) {
      const parts = args.trim().split(/\s+/u).filter(Boolean);
      const selected = parts[0];
      if (
        (parts.length > 1 && selected !== 'explain') ||
        (selected !== undefined &&
          !commands.some((command) => command === selected))
      ) {
        ctx.ui.notify(
          'Usage: /sandbox [status|explain <path>|on|off|add|remove|list|reset|diff|help]',
          'warning',
        );
        return;
      }
      let command: Command =
        commands.find((value) => value === selected) ?? 'status';
      if (!parts.length) {
        if (ctx.mode === 'tui' && ctx.hasUI) {
          const choice = await ctx.ui.select('Sandbox management', [
            ...commands,
          ]);
          if (!choice) {
            return;
          }
          const chosen = commands.find((value) => value === choice);
          if (!chosen) {
            return;
          }
          command = chosen;
        }
      }
      if (command === 'explain') {
        if (!sandbox || !configuration?.active) {
          ctx.ui.notify(
            'No active sandbox worker. Check /sandbox status.',
            'info',
          );
          return;
        }
        const input = selected
          ? args.trim().slice(command.length).trim()
          : await ctx.ui.input('Path to check');
        if (input === undefined) {
          return;
        }
        if (!input.trim() || /[\p{Cc}\p{Cf}]/u.test(input)) {
          ctx.ui.notify('Usage: /sandbox explain <path>', 'warning');
          return;
        }
        try {
          const path = resolveToolPath(input, ctx.cwd);
          const probe = await sandbox.inspect(path, ctx.signal);
          const state = policyState(configuration);
          if (!state || ctx.signal?.aborted) {
            return;
          }
          const report = accessReport(
            sandbox.root,
            path,
            probe,
            configuration.agentDir,
            state,
          );
          ctx.ui.notify(
            sanitizeTerminalText(sessionSecretMask(pi.events).mask(report)),
            'info',
          );
        } catch {
          if (!ctx.signal?.aborted) {
            ctx.ui.notify(
              'Could not check the path in the sandbox worker.',
              'warning',
            );
          }
        }
        return;
      }
      if (
        command === 'on' ||
        command === 'off' ||
        command === 'add' ||
        command === 'remove' ||
        command === 'reset'
      ) {
        if (!canEdit(ctx, configuration) || !configuration) {
          return;
        }
        const basePolicy = configuration.basePolicy;
        if (!basePolicy) {
          return;
        }
        if (command === 'on' || command === 'off') {
          await changeMode(configuration, command, ctx);
          return;
        }
        if (command === 'add') {
          await addEntry(configuration, ctx);
          return;
        }
        if (command === 'remove') {
          await removeEntry(configuration, ctx);
          return;
        }
        const changed =
          configuration.overrides.mode !== null ||
          entries.some(
            ([, field]) => configuration.overrides[field].length > 0,
          );
        if (!changed) {
          ctx.ui.notify('No user sandbox overrides to reset.', 'info');
          return;
        }
        if (
          !(await confirmAction(ctx, {
            title: 'Reset sandbox overrides?',
            body: `Clear user-added rules and restore the configured mode after restart?${
              basePolicy.switchableDefault === 'off'
                ? '\n\nAfter restart, tools will run with your full user permissions.'
                : ''
            }\n\n${sandboxReport(configuration, 'diff')}`,
            action: 'Reset overrides',
          }))
        ) {
          return;
        }
        const next = emptyOverrides();
        await saveOverrides(
          configuration.agentDir,
          next,
          configuration.overrides,
        );
        configuration.overrides = next;
        ctx.ui.notify(
          'Sandbox overrides cleared. Restart Agent to apply the configured policy.',
          'warning',
        );
        return;
      }
      const text = sanitizeTerminalText(
        sessionSecretMask(pi.events).mask(
          sandboxReport(configuration, command),
        ),
      );
      ctx.ui.notify(text, 'info');
    },
  });
}
