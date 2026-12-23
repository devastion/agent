import { exportStatus } from '@devastion/telemetry';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runCommand } from '@devastion/lib/execution';
import { memoryDatabasePath } from '@devastion/lib/files';
import {
  sessionSecretMask,
  installWorkspaceTrust,
  isTrustedWorkspace,
} from '@devastion/lib/permissions';
import type { Sandbox } from '@devastion/lib/permissions';
import {
  sanitizeTerminalText,
  modelLabel,
  openPageBrowser,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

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

type DoctorOptions = {
  enabled: Array<string>;
  listRoles: (context: ExtensionContext) => Promise<{
    roles: ReadonlyMap<string, { name: string; source?: string } | undefined>;
    diagnostics: Array<string>;
  }>;
  sandbox?: Sandbox | undefined;
  database?: string | null | undefined;
  neovim?: string | null | undefined;
};

export default function doctor(
  pi: ExtensionAPI,
  { enabled, listRoles, sandbox, database, neovim }: DoctorOptions,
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
      for (const signal of ['TRACES', 'METRICS'] as const) {
        lines.push(
          `${signal}  ${enabled.includes('telemetry') ? exportStatus(signal) : 'disabled'}`,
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
      if (neovim) {
        lines.push(
          'Configured Neovim  ' + (existsSync(neovim) ? 'present' : 'missing'),
        );
      }
      if (enabled.includes('subagents')) {
        const { roles, diagnostics } = await listRoles(ctx);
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
      await openPageBrowser(ctx, (browser) => ({
        title: 'Agent diagnostics',
        text: sanitizeTerminalText(
          sessionSecretMask(pi.events).mask(lines.join('\n')),
        ),
        actions: [{ label: 'Done', run: () => browser.close() }],
      }));
    },
  });
}
