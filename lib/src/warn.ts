import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

/** Shows a warning, also in modes without a UI. */
export function warn(ctx: ExtensionContext, text: string) {
  if (ctx.hasUI) {
    ctx.ui.notify(text, 'warning');
  } else {
    process.stderr.write(text + '\n');
  }
}
