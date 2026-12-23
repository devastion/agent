import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export function warn(ctx: ExtensionContext, text: string) {
  if (ctx.hasUI) {
    ctx.ui.notify(text, 'warning');
  } else {
    process.stderr.write(text + '\n');
  }
}
