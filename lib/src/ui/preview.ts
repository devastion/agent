import type { Component } from '@earendil-works/pi-tui';

import type { OverlayEnv, OverlayView } from './overlay.ts';
import { frame, frameRows, innerWidth } from './frame.ts';
import { fit } from './layout.ts';
import { glyphs, glyphSetNames, withGlyphs } from './tokens.ts';
import type { GlyphSet } from './tokens.ts';
import { samples } from './gallery.ts';

const widths = [40, 80, 120, 160];
const names = [...new Set(samples.map(({ name }) => name))];

function hintLine(busy: boolean): string {
  return busy
    ? 'keys go to the sample until it closes'
    : 'up/down component   s state   h/l width   g glyphs   enter interact   esc close';
}

export function createPreview(
  env: OverlayEnv,
  done: () => void,
  initialName?: string,
): OverlayView {
  let nameIndex = Math.max(0, names.indexOf(initialName ?? names[0] ?? ''));
  let stateIndex = 0;
  let widthIndex = 1;
  let set: GlyphSet = glyphs().set;
  let interacting = false;
  let component: Component | undefined;

  const states = () => samples.filter(({ name }) => name === names[nameIndex]);
  const current = () => {
    const sample = states()[stateIndex];
    component ??= sample?.build({
      ...env,
      rows: () => Math.max(1, env.rows() - frameRows),
      done() {
        interacting = false;
        component = undefined;
        env.redraw();
      },
    });
    return { sample, component };
  };
  const show = (name: number, state: number) => {
    nameIndex = (name + names.length) % names.length;
    stateIndex = state % Math.max(1, states().length);
    component = undefined;
  };

  return {
    capturesViewportInput: true,
    render(width) {
      return withGlyphs(set, () => {
        const { sample, component: view } = current();
        const inner = innerWidth(width);
        const target = Math.max(
          20,
          Math.min(widths[widthIndex] ?? inner, inner),
        );
        const g = glyphs();
        return frame(
          env.theme,
          width,
          (view?.render(target) ?? []).slice(
            0,
            Math.max(1, env.rows() - frameRows),
          ),
          {
            title: `${sample?.name ?? 'UI'} ${g.dot} ${sample?.state ?? ''}`,
            badge: `${target} cols ${g.dot} ${set} ${g.dot} ${nameIndex + 1} / ${names.length}`,
            footer: (room) => fit(hintLine(interacting), room),
          },
        );
      });
    },
    invalidate() {
      component?.invalidate();
    },
    handleInput(data: string) {
      withGlyphs(set, () => {
        if (interacting) {
          component?.handleInput?.(data);
          env.redraw();
          return;
        }
        if (env.keys.matches(data, 'tui.select.cancel')) {
          done();
          return;
        }
        if (env.keys.matches(data, 'tui.select.up')) {
          show(nameIndex - 1, 0);
        } else if (env.keys.matches(data, 'tui.select.down')) {
          show(nameIndex + 1, 0);
        } else if (data === 's') {
          show(nameIndex, stateIndex + 1);
        } else if (data === 'g') {
          set =
            glyphSetNames[
              (glyphSetNames.indexOf(set) + 1) % glyphSetNames.length
            ] ?? set;
          component = undefined;
        } else if (data === 'h') {
          widthIndex = Math.max(0, widthIndex - 1);
        } else if (data === 'l') {
          widthIndex = Math.min(widths.length - 1, widthIndex + 1);
        } else if (env.keys.matches(data, 'tui.select.confirm')) {
          interacting = current().component?.handleInput !== undefined;
        }
        env.redraw();
      });
    },
  };
}
