import type { Shape } from './text-buffer.ts';

export type VisualMode = 'VISUAL' | 'V-LINE' | 'V-BLOCK';

const shapes: Readonly<Record<VisualMode, Shape>> = {
  VISUAL: 'char',
  'V-LINE': 'line',
  'V-BLOCK': 'block',
};

const modes: Readonly<Record<Shape, VisualMode>> = {
  char: 'VISUAL',
  line: 'V-LINE',
  block: 'V-BLOCK',
};

const visualKeys: Readonly<Record<string, VisualMode>> = {
  v: 'VISUAL',
  V: 'V-LINE',
  'ctrl+v': 'V-BLOCK',
};

export function visualShape(mode: VisualMode): Shape {
  return shapes[mode];
}

export function visualMode(shape: Shape): VisualMode {
  return modes[shape];
}

export function visualModeForKey(key: string): VisualMode | undefined {
  return visualKeys[key];
}
