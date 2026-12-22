import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { displayLabel, modelLabel } from './display-label.ts';
import { frame, innerWidth } from './frame.ts';
import { fit, joinFitting, middle, spread } from './layout.ts';
import { meter } from './meter.ts';
import { styles, usageTone } from './style.ts';
import { breakpoints, glyphs } from './tokens.ts';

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
  const icons = width >= breakpoints.icons;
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
      s.strong(middle(workspace, available - right)),
      s.title(middle(model, right)),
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
            middle(branch, branchWidth - visibleWidth(branchPrefix)),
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
    (width >= breakpoints.icons ? g.icon.context : 'ctx ') + label,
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

export interface StatuslineState {
  workspace: string;
  branch: string;
  model: ExtensionContext['model'];
  thinking: string;
  /** The model that a virtual model last used. */
  routed: string;
  usage: Usage;
  /** Minutes since the session started. */
  elapsed: number;
  /** Status texts of other extensions. */
  statuses: ReadonlyArray<{ text: string; priority: number }>;
}

/** Draws the footer: workspace and model, usage, and extension statuses. */
export function statusline(
  theme: Theme,
  width: number,
  state: StatuslineState,
) {
  if (width <= 0) {
    return [];
  }
  const framed = width >= breakpoints.framed;
  const inner = framed ? innerWidth(width, 'bracket') : width;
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
