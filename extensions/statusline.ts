import { entryUsage } from '@devastion/lib/sessions';
import { basename } from 'node:path';
import {
  displayLabel,
  fit,
  frame,
  frameInnerWidth,
  glyphs,
  joinFitting,
  modelLabel,
  spread,
  styles,
  truncateMiddle,
  usageTone,
  widthBreakpoints,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';

function meter(
  cells: number,
  ratio: number | undefined,
  paint: (text: string, filled: boolean) => string = (text) => text,
): string {
  const size = Math.max(0, Math.floor(cells));
  if (!size) {
    return '';
  }
  const { full, half, empty } = glyphs().meter;
  const value =
    ratio !== undefined && Number.isFinite(ratio)
      ? Math.max(0, Math.min(1, ratio))
      : 0;
  const halves = Math.round(value * size * 2);
  const whole = Math.floor(halves / 2);
  const odd = halves % 2;
  return (
    paint(full.repeat(whole) + (odd ? half : ''), true) +
    paint(empty.repeat(size - whole - odd), false)
  );
}

const tokens = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

function identityRow(
  theme: Theme,
  width: number,
  workspace: string,
  branch: string,
  model: string,
  thinking: string,
  routed: string,
): string {
  const g = glyphs();
  const s = styles(theme);
  const icons = width >= widthBreakpoints.icons;
  const project = s.strong((icons ? g.icon.folder : '') + workspace);
  const name = s.title((icons ? g.icon.model : '') + model);
  const gap = width < 8 ? 1 : 2;
  const room = width - visibleWidth(project + name) - gap;
  if (room < 0) {
    if (width < 3) {
      return s.title(fit(model, width));
    }
    const available = width - gap;
    const left = Math.min(visibleWidth(workspace), Math.floor(available / 2));
    const right = Math.min(visibleWidth(model), available - left);
    return spread(
      s.strong(truncateMiddle(workspace, available - right)),
      s.title(truncateMiddle(model, right)),
      width,
    );
  }

  const dot = s.chrome(` ${g.dot} `);
  const level = thinking ? dot + s.meta(g.icon.thinking + thinking) : '';
  const route = routed ? s.meta(` ${g.arrow.right} ${routed}`) : '';
  const branchPrefix = `  ${g.icon.branch}`;
  const branchRoom = Math.min(visibleWidth(branchPrefix + branch), 9);
  const reserve = branch && room >= branchRoom ? branchRoom : 0;
  const extra = room - reserve;
  const detail =
    [level + route, level, route].find((text) => visibleWidth(text) <= extra) ??
    '';
  const branchWidth = room - visibleWidth(detail);
  const branchLabel =
    branch && branchWidth >= branchRoom
      ? s.meta(
          branchPrefix +
            truncateMiddle(branch, branchWidth - visibleWidth(branchPrefix)),
        )
      : '';
  return spread(project + branchLabel, name + detail, width);
}

interface Usage {
  percent: number | undefined;
  input: number;
  output: number;
  turns: number;
}

function usageRow(
  theme: Theme,
  width: number,
  { percent, input, output, turns }: Usage,
  elapsed: number,
): string {
  const value =
    percent !== undefined && Number.isFinite(percent)
      ? Math.max(0, percent)
      : undefined;
  const g = glyphs();
  const s = styles(theme);
  const tone = usageTone(value);
  const label = value === undefined ? '?' : `${value.toFixed(1)}%`;
  const context = s.tone(
    tone,
    (width >= widthBreakpoints.icons ? g.icon.context : 'ctx ') + label,
  );
  if (visibleWidth(context) > width) {
    return s.tone(tone, fit(label, width));
  }

  const time = `${g.icon.turns}${turns} ${g.dot} ${g.icon.clock}${elapsed}m`;
  const counts = `${g.icon.input}${tokens.format(input)}  ${g.icon.output}${tokens.format(output)}`;
  const right = s.meta(
    [`${counts}  ${time}`, time, `${elapsed}m`].find(
      (text) => visibleWidth(context + text) + 2 <= width,
    ) ?? '',
  );
  const room = width - visibleWidth(context + right);
  const bar =
    value !== undefined && room >= 8
      ? '  ' +
        meter(Math.min(20, room - 4), value / 100, (text, filled) =>
          s.tone(filled ? tone : 'dim', text),
        )
      : '';
  return spread(context + bar, right, width);
}

interface StatuslineState {
  workspace: string;
  branch: string;
  model: ExtensionContext['model'];
  thinking: string;

  routed: string;
  usage: Usage;

  elapsed: number;

  statuses: ReadonlyArray<{ text: string; priority: number }>;
}

function statusline(theme: Theme, width: number, state: StatuslineState) {
  if (width <= 0) {
    return [];
  }
  const framed = width >= widthBreakpoints.framed;
  const inner = framed ? frameInnerWidth(width, 'bracket') : width;
  const body = [
    identityRow(
      theme,
      inner,
      state.workspace,
      displayLabel(state.branch),
      modelLabel(state.model),
      displayLabel(state.thinking),
      state.routed,
    ),
    usageRow(theme, inner, state.usage, state.elapsed),
  ];
  const rows = framed
    ? frame(theme, width, body, { variant: 'bracket' })
    : body;
  const s = styles(theme);
  const g = glyphs();
  const statuses = state.statuses.map(({ text, priority }) => {
    const label = displayLabel(text);
    return { text: label ? s.meta(label) : '', priority };
  });
  const status = joinFitting(statuses, width, s.chrome(` ${g.dot} `));
  return status ? [...rows, status] : rows;
}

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
