import type { OverlayEnv } from './overlay.ts';

export function renderStateGuard<T extends object>(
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

    current,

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
