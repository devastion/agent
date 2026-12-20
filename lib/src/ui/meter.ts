import { glyphs } from './tokens.ts';

export function meter(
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
