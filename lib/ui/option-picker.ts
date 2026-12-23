import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export async function chooseOptionIndex(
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
