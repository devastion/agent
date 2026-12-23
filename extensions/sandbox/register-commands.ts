import { confirmAction } from '@devastion/lib/ui';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { ApprovalState } from './approvals/session-state.ts';
import { sandboxCommands } from './sandbox-command.ts';
import type { SandboxConfiguration } from './configuration.ts';
import type { SandboxRuntime } from './runtime.ts';

export function sandboxCommandsExtension(
  sandbox: SandboxRuntime | undefined,
  approvalState: ApprovalState,
  configuration: SandboxConfiguration | undefined,
  guardEnabled: boolean,
) {
  return (pi: ExtensionAPI) => {
    sandboxCommands(pi, configuration, sandbox);
    pi.registerCommand('yolo', {
      description:
        'Toggle automatic approval of eligible requests for this session',
      getArgumentCompletions(prefix) {
        return ['on', 'off', 'status']
          .values()
          .filter((value) => value.startsWith(prefix))
          .map((value) => ({ value, label: value }))
          .toArray();
      },
      async handler(args, ctx) {
        const command = args.trim();
        if (!['', 'on', 'off', 'status'].includes(command)) {
          ctx.ui.notify('Usage: /yolo [on|off|status]', 'warning');
          return;
        }
        if (command === 'status') {
          const protections = sandbox
            ? `network ${sandbox.policy.network}; destructive commands ${sandbox.policy.destructiveCommands}`
            : guardEnabled
              ? 'network allow; destructive commands ask'
              : 'sandbox and guard disabled';
          ctx.ui.notify(
            `YOLO ${approvalState.enabled ? 'on' : 'off'}; ${protections}; restore and private-file approvals remain unchanged.`,
            'info',
          );
          return;
        }
        if (command === 'off' || (command === '' && approvalState.enabled)) {
          approvalState.disable();
          ctx.ui.setStatus('yolo', undefined);
          ctx.ui.notify('YOLO off.', 'info');
          return;
        }
        if (approvalState.enabled) {
          return;
        }
        if (ctx.mode !== 'tui' || !ctx.hasUI) {
          ctx.ui.notify(
            'Enabling YOLO requires the interactive terminal.',
            'warning',
          );
          return;
        }
        if (!ctx.isIdle()) {
          ctx.ui.notify(
            'Wait for the session to become idle before enabling YOLO.',
            'warning',
          );
          return;
        }
        if (!sandbox && !guardEnabled) {
          ctx.ui.notify(
            'No eligible approval prompts are configured.',
            'warning',
          );
          return;
        }
        const confirmed = await confirmAction(ctx, {
          title: 'Enable YOLO?',
          body: `Destructive commands and file overwrites will be approved automatically, including in subagents. Network, restore and private-file approvals remain unchanged. ${sandbox ? 'Seatbelt isolation remains active.' : 'Tools retain ordinary user permissions because no sandbox is active.'}`,
          action: 'Enable YOLO',
        });
        if (confirmed && ctx.isIdle()) {
          approvalState.enable();
          ctx.ui.setStatus('yolo', 'YOLO ON');
          ctx.ui.notify('YOLO on for this session.', 'warning');
        }
      },
    });
    pi.on('session_start', (_event, ctx) => {
      approvalState.reset();
      ctx.ui.setStatus('yolo', undefined);
    });
    pi.on('session_shutdown', (_event, ctx) => {
      approvalState.reset();
      ctx.ui.setStatus('yolo', undefined);
    });
  };
}
