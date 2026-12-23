export function overlayRows(terminalRows: number, percent: number, margin = 1) {
  return Math.max(
    1,
    Math.min(
      Math.floor((terminalRows * percent) / 100),
      terminalRows - 2 * margin,
    ),
  );
}

export function scrollOffset(
  offset: number,
  selected: number,
  size: number,
  total: number,
) {
  const rows = Math.max(1, size);
  let next = Math.min(offset, selected);
  if (selected >= next + rows) {
    next = selected - rows + 1;
  }
  return Math.max(0, Math.min(next, total - rows));
}

export interface ScrollWindow {
  rows: number;
  offset: number;
  total: number;
}

export function scrollThumb({
  rows,
  offset,
  total,
}: ScrollWindow): readonly [start: number, end: number] | undefined {
  if (rows <= 0 || total <= rows) {
    return undefined;
  }
  const size = Math.max(1, Math.min(rows, Math.round((rows * rows) / total)));
  const travel = rows - size;
  const position = Math.max(0, Math.min(1, offset / (total - rows)));
  const start = Math.round(position * travel);
  return [start, start + size];
}
