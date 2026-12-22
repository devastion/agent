import { exportOptions } from '@devastion/telemetry';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  memoryDatabasePath,
  runCommand,
  sessionMask,
  installWorkspaceTrust,
  isTrustedWorkspace,
} from '@devastion/lib';
import { cleanText, modelLabel, openSkillBrowser } from '@devastion/lib/ui';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Sandbox } from './sandbox/runtime.ts';
import { discoverRoles } from './subagents/roles.ts';

/** Describes how far tools are confined, for the diagnostics panel. */
export function sandboxStatus(
  isActive: boolean,
  platform: NodeJS.Platform,
): string {
  if (isActive) {
    return 'active';
  }
  const state = platform === 'darwin' ? 'off' : `unavailable on ${platform}`;
  return `${state}, tools run with your full permissions`;
}

function databaseHealth(path: string) {
  if (!existsSync(path)) {
    return 'not created';
  }
  try {
    using db = new DatabaseSync(path, { readOnly: true, timeout: 500 });
    return db.prepare('PRAGMA quick_check(1)').get()?.['quick_check'] === 'ok'
      ? 'ok'
      : 'check failed';
  } catch {
    return 'unavailable';
  }
}

export default function doctor(
  pi: ExtensionAPI,
  enabled: Array<string>,
  sandbox?: Sandbox,
  database?: string | null,
  rolesDir?: string | null,
  nvim?: string | null,
) {
  installWorkspaceTrust(pi);
  pi.registerCommand('doctor', {
    description: 'Inspect Agent configuration and resource origins',
    async handler(_, ctx) {
      if (!ctx.hasUI || ctx.mode !== 'tui') {
        return;
      }
      const lines = [
        'Extensions  ' + enabled.join(', '),
        'Model  ' + modelLabel(ctx.model, true),
        'Available models  ' + ctx.modelRegistry.getAvailable().length,
        'Project trust  ' + (isTrustedWorkspace(ctx) ? 'trusted' : 'untrusted'),
        'Sandbox  ' + sandboxStatus(sandbox !== undefined, process.platform),
        'Memory  ' +
          (enabled.includes('memory')
            ? databaseHealth(memoryDatabasePath(database))
            : 'disabled'),
      ];
      const env = process.env;
      for (const signal of ['TRACES', 'METRICS'] as const) {
        const prefix = 'OTEL_EXPORTER_OTLP_';
        const endpoint =
          env[prefix + signal + '_ENDPOINT'] || env[prefix + 'ENDPOINT'];
        const off =
          !enabled.includes('telemetry') ||
          env['OTEL_SDK_DISABLED']?.toLowerCase() === 'true';
        const valid = exportOptions(signal);
        lines.push(
          signal +
            '  ' +
            (off
              ? 'disabled'
              : !endpoint
                ? 'no endpoint'
                : valid
                  ? 'configured'
                  : 'invalid configuration'),
        );
      }
      lines.push('', 'Executables');
      try {
        const result = await runCommand(
          'for f in git rg fd nvim; do if command -v "$f" >/dev/null; then echo "$f available"; else echo "$f missing"; fi; done',
          ctx.cwd,
          ctx.signal ?? new AbortController().signal,
          sandbox?.shell(ctx),
        );
        lines.push(result.output.trim());
      } catch {
        lines.push('Probe unavailable');
      }
      if (nvim) {
        lines.push(
          'Configured Neovim  ' + (existsSync(nvim) ? 'present' : 'missing'),
        );
      }
      if (enabled.includes('subagents')) {
        const { roles, diagnostics } = await discoverRoles(
          getAgentDir(),
          ctx.cwd,
          isTrustedWorkspace(ctx),
          () => true,
          rolesDir,
        );
        lines.push(
          '',
          'Roles',
          ...[...roles.values()].flatMap((role) =>
            role ? [`${role.name}  ${role.source ?? 'bundled'}`] : [],
          ),
          ...diagnostics,
        );
      }
      lines.push(
        '',
        'Resources',
        ...pi
          .getCommands()
          .values()
          .filter((c) => c.source !== 'extension')
          .map((c) => `${c.source}  ${c.name}  ${c.sourceInfo.path}`),
      );
      await openSkillBrowser(ctx, (browser) => ({
        title: 'Agent diagnostics',
        text: cleanText(sessionMask(pi.events).mask(lines.join('\n'))),
        actions: [{ label: 'Done', run: () => browser.close() }],
      }));
    },
  });
}
