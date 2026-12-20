import { displayLabel } from './display-label.ts';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

export async function choose(
  ctx: ExtensionContext,
  title: string,
  options: Array<string>,
  signal?: AbortSignal,
) {
  const selected = await ctx.ui.select(
    title,
    options,
    signal ? { signal } : undefined,
  );
  const index = selected === undefined ? -1 : options.indexOf(selected);
  return index < 0 ? undefined : index;
}

export async function openCommandPalette(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  signal: AbortSignal,
) {
  const commands = pi.getCommands();
  const choice = await choose(
    ctx,
    'Command palette',
    commands.map(({ name, description }) =>
      displayLabel(description ? `/${name}  ${description}` : `/${name}`),
    ),
    signal,
  );
  const command = choice === undefined ? undefined : commands[choice];
  if (command && !signal.aborted) {
    ctx.ui.pasteToEditor(
      `/${command.name}${command.source === 'skill' ? '' : ' '}`,
    );
  }
}
