import type { OverlayEnv } from './overlay.ts';

/**
 * Remembers what the last frame showed. A view asks it before it accepts a
 * choice, so a key press can't confirm something that was not on screen or
 * that a resize has moved.
 */
export function displayGuard<T extends object>(
  env: Pick<OverlayEnv, 'rows' | 'terminal'>,
) {
  let shown: { state: T; rows: number; columns: number } | undefined;
  const current = () =>
    shown?.rows === env.rows() && shown.columns === env.terminal().columns
      ? shown.state
      : undefined;
  return {
    show(state: T) {
      shown = { state, rows: env.rows(), columns: env.terminal().columns };
    },
    clear() {
      shown = undefined;
    },
    /** What the last frame showed, unless the terminal changed size since. */
    current,
    /** Whether the last frame showed exactly this state. */
    shows(state: T) {
      const last = current();
      if (!last) {
        return false;
      }
      for (const key in state) {
        if (!Object.is(last[key], state[key])) {
          return false;
        }
      }
      return true;
    },
  };
}
