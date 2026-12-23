import { entryUsage } from '@devastion/lib';
import { basename } from 'node:path';
import { displayLabel, glyphs, statusline } from '@devastion/lib/ui';
import type { StatuslineState } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

function readUsage(
  ctx: ExtensionContext,
): StatuslineState['usage'] & { routed: string } {
  let input = 0;
  let output = 0;
  for (const entry of ctx.sessionManager.getEntries()) {
    const usage = entryUsage(entry);
    if (usage) {
      input += usage.input;
      output += usage.output;
    }
  }
  let turns = 0;
  let routed = '';
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type === 'model_change') {
      routed = '';
      continue;
    }
    if (entry.type !== 'message') {
      continue;
    }
    const message = entry.message;
    if (message.role === 'user') {
      turns++;
    }
    if (
      ctx.model?.api === 'pi-virtual' &&
      message.role === 'assistant' &&
      message.provider !== 'router' &&
      message.stopReason !== 'error' &&
      message.stopReason !== 'aborted'
    ) {
      routed = [message.model, message.thinkingLevel ?? '']
        .values()
        .map(displayLabel)
        .filter(Boolean)
        .toArray()
        .join(` ${glyphs().dot} `);
    }
  }
  return {
    input,
    output,
    turns,
    routed,
    percent: ctx.getContextUsage()?.percent ?? undefined,
  };
}

export default function statuslineExtension(pi: ExtensionAPI): void {
  let redraw: (() => void) | undefined;
  let dispose: (() => void) | undefined;
  const refresh = () => redraw?.();
  pi.on('model_select', refresh);
  pi.on('thinking_level_select', refresh);
  pi.on('session_tree', refresh);
  pi.on('session_compact', refresh);
  pi.on('session_shutdown', () => dispose?.());

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui' || !ctx.hasUI) {
      return;
    }
    ctx.ui.setFooter((tui, theme, data) => {
      dispose?.();
      const requestRender = () => tui.requestRender();
      redraw = requestRender;
      const startedAt = Date.now();
      const timer = setInterval(requestRender, 60_000);
      timer.unref();
      const unsubscribe = data.onBranchChange(requestRender);
      const stop = () => {
        if (dispose === stop) {
          dispose = undefined;
          redraw = undefined;
          clearInterval(timer);
          unsubscribe();
        }
      };
      dispose = stop;
      let cache:
        | {
            leaf: string | null;
            model: ExtensionContext['model'];
            usage: ReturnType<typeof readUsage>;
          }
        | undefined;

      return {
        render(width) {
          const { model, sessionManager, thinkingLevel } = ctx;
          const leaf = sessionManager.getLeafId();
          if (!cache || cache.leaf !== leaf || cache.model !== model) {
            cache = { leaf, model, usage: readUsage(ctx) };
          }

          const cwd = sessionManager.getCwd();
          return statusline(theme, width, {
            workspace: displayLabel(basename(cwd) || cwd) || 'workspace',
            branch: data.getGitBranch() ?? '',
            model,
            thinking: model?.reasoning ? (thinkingLevel ?? '') : '',
            routed: cache.usage.routed,
            usage: cache.usage,
            elapsed: Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)),
            statuses: [...data.getExtensionStatuses()]
              .toSorted(([a], [b]) => a.localeCompare(b))
              .map(([key, text]) => ({
                text,
                priority: key === 'yolo' ? 2 : key === 'ssh' ? 1 : 0,
              })),
          });
        },
        invalidate() {
          cache = undefined;
        },
        dispose: stop,
      };
    });
  });
}
