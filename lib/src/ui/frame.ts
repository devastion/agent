import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';

import { center, fit, pad } from './layout.ts';
import { scrollThumb } from './scroll.ts';
import type { ScrollWindow } from './scroll.ts';
import { styles } from './style.ts';
import type { Tone } from './style.ts';
import { glyphs } from './tokens.ts';

export const divider = Symbol('divider');

export type FrameRow = string | typeof divider;

export type FrameVariant = 'box' | 'bracket';

export interface FrameOptions {
  variant?: FrameVariant;
  title?: string;

  tone?: Tone;

  badge?: string;

  footer?: string | ((width: number) => string);
  align?: 'left' | 'center';

  scroll?: ScrollWindow & { first: number };
}

const minimumWidth = { box: 7, bracket: 9 } as const;
const chromeCells = { box: 4, bracket: 6 } as const;

export function innerWidth(width: number, variant: FrameVariant = 'box') {
  const size = Math.max(0, Math.floor(width));
  return size < minimumWidth[variant] ? size : size - chromeCells[variant];
}

export const frameRows = 2;

export function frame(
  theme: Theme,
  width: number,
  body: ReadonlyArray<FrameRow>,
  options: FrameOptions = {},
): Array<string> {
  const size = Math.floor(width);
  if (size <= 0) {
    return [];
  }
  const { variant = 'box' } = options;
  const g = glyphs();
  const s = styles(theme);
  if (size < minimumWidth[variant]) {
    return body.map((row) =>
      row === divider ? s.chrome(g.rule.repeat(size)) : pad(row, size),
    );
  }
  return variant === 'box'
    ? box(theme, size, body, options)
    : bracket(theme, size, body);
}

export function ruleRoom(width: number, labels: 1 | 2 = 1): number {
  return Math.max(0, Math.floor(width) - 4 * labels - 1);
}

export function ruleLine(
  theme: Theme,
  width: number,
  labels: { left?: string; right?: string } = {},
): string {
  const size = Math.floor(width);
  if (size <= 0) {
    return '';
  }
  const g = glyphs();
  const s = styles(theme);
  const rule = (count: number) => s.chrome(g.rule.repeat(Math.max(0, count)));

  const around = 4;
  const right = fit(labels.right ?? '', size - around);
  const rightCells = visibleWidth(right);
  const tail = rightCells ? ` ${right} ${s.chrome(g.rule.repeat(2))}` : '';
  const tailCells = rightCells ? rightCells + around : 0;

  const left = fit(labels.left ?? '', size - tailCells - around - 1);
  const leftCells = visibleWidth(left);
  const head = leftCells ? `${s.chrome(g.rule.repeat(2))} ${left} ` : '';
  const headCells = leftCells ? leftCells + around : 0;
  return head + rule(size - headCells - tailCells) + tail;
}

function box(
  theme: Theme,
  width: number,
  body: ReadonlyArray<FrameRow>,
  { title = '', tone, badge = '', footer = '', align, scroll }: FrameOptions,
): Array<string> {
  const g = glyphs();
  const s = styles(theme);
  const inner = width - chromeCells.box;
  const rule = (count: number) => g.rule.repeat(Math.max(0, count));
  const thumb = scroll && scrollThumb(scroll);
  const side = s.chrome(g.side);

  const labelRoom = width - 6;
  const label = fit(badge, labelRoom);
  const labelCells = visibleWidth(label);
  const badgeEnd = s.chrome(` ${g.rule}${g.corner.topRight}`);
  let top: string;
  if (!title) {
    const count = width - labelCells - 5;
    top =
      labelCells && count >= 1
        ? s.chrome(`${g.corner.topLeft}${rule(count)} `) +
          s.meta(label) +
          badgeEnd
        : s.chrome(`${g.corner.topLeft}${rule(width - 2)}${g.corner.topRight}`);
  } else {
    const open = s.chrome(`${g.corner.topLeft}${g.rule} `);

    const room = width - labelCells - 9;
    if (labelCells && room >= 4) {
      const heading = fit(title, room);
      top =
        open +
        s.title(heading, tone) +
        s.chrome(` ${rule(width - visibleWidth(heading) - labelCells - 8)} `) +
        s.meta(label) +
        badgeEnd;
    } else {
      const heading = fit(title, labelRoom);
      top =
        open +
        s.title(heading, tone) +
        s.chrome(
          ` ${rule(width - visibleWidth(heading) - 5)}${g.corner.topRight}`,
        );
    }
  }

  const hints = fit(
    typeof footer === 'function' ? footer(labelRoom) : footer,
    labelRoom,
  );
  const bottom = hints
    ? s.chrome(`${g.corner.bottomLeft}${g.rule} `) +
      hints +
      s.chrome(
        ` ${rule(width - visibleWidth(hints) - 5)}${g.corner.bottomRight}`,
      )
    : s.chrome(
        `${g.corner.bottomLeft}${rule(width - 2)}${g.corner.bottomRight}`,
      );

  const rows = body.map((row, index) => {
    if (row === divider) {
      return s.chrome(
        `${g.corner.teeLeft}${rule(width - 2)}${g.corner.teeRight}`,
      );
    }
    const at = scroll ? index - scroll.first : -1;
    const right =
      thumb && at >= thumb[0] && at < thumb[1] ? s.accent(g.thumb) : side;
    return align === 'center'
      ? side + center(fit(row, inner), width - 2, true) + right
      : `${side} ${pad(row, inner)} ${right}`;
  });
  return [top, ...rows, bottom];
}

function bracket(
  theme: Theme,
  width: number,
  body: ReadonlyArray<FrameRow>,
): Array<string> {
  const g = glyphs();
  const s = styles(theme);
  const inner = width - chromeCells.bracket;
  const last = body.length - 1;
  return body.map((row, index) => {
    const text =
      row === divider ? s.chrome(g.rule.repeat(inner)) : pad(row, inner);
    if (last === 0) {
      return `${s.chrome(`${g.rule}${g.rule} `)}${text}${s.chrome(` ${g.rule}${g.rule}`)}`;
    }
    if (index === 0) {
      return `${s.chrome(`${g.corner.topLeft}${g.rule} `)}${text}${s.chrome(` ${g.rule}${g.corner.topRight}`)}`;
    }
    if (index === last) {
      return `${s.chrome(`${g.corner.bottomLeft}${g.rule} `)}${text}${s.chrome(` ${g.rule}${g.corner.bottomRight}`)}`;
    }
    return `${s.chrome(g.side)}  ${text}  ${s.chrome(g.side)}`;
  });
}
