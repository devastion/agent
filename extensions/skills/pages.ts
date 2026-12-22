import { errorMessage, isTrustedWorkspace } from '@devastion/lib';
import { displayLabel } from '@devastion/lib/ui';
import type { SkillBrowser, SkillBrowserPage } from '@devastion/lib/ui';
import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';

export const stateLabels = {
  managed: 'Managed',
  local: 'Local',
  missing: 'Missing',
} as const;

export function errorLabel(error: unknown) {
  return displayLabel(errorMessage(error));
}

function offline() {
  return /^(1|true|yes)$/iu.test(process.env['PI_OFFLINE'] ?? '');
}

export function assertWritable(ctx: ExtensionCommandContext) {
  if (!isTrustedWorkspace(ctx)) {
    throw new Error('Trust this project in Pi before changing its skills.');
  }
}

export function assertOnline() {
  if (offline()) {
    throw new Error(
      'Pi is offline. Start it with network access to search or fetch skills.',
    );
  }
}

export function release(
  resource: { dispose(): Promise<void> },
  ctx: ExtensionCommandContext,
) {
  void resource
    .dispose()
    .catch((error: unknown) => ctx.ui.notify(errorLabel(error), 'warning'));
}

export type SkillPages = ReturnType<typeof createPages>;

/** Shows errors and loading states in the skill browser. */
export function createPages(
  ctx: ExtensionCommandContext,
  browser: SkillBrowser,
) {
  const back = { label: 'Back', run: () => browser.back() };

  function showError(title: string, error: unknown) {
    browser.push({ title, text: errorLabel(error), actions: [back] });
  }

  function load(
    title: string,
    summary: string,
    read: (signal: AbortSignal) => Promise<SkillBrowserPage>,
  ) {
    const controller = new AbortController();
    const working: SkillBrowserPage = {
      title,
      summary,
      close: () => controller.abort(),
    };
    browser.push(working);
    void read(controller.signal)
      .then((next) => {
        if (browser.current(working)) {
          browser.replace(next);
        } else {
          next.close?.();
        }
      })
      .catch((error: unknown) => {
        if (browser.current(working)) {
          browser.replace({
            title,
            text: errorLabel(error),
            actions: [
              back,
              {
                label: 'Retry',
                run() {
                  browser.back();
                  load(title, summary, read);
                },
              },
            ],
          });
        }
      });
  }

  return { ctx, browser, back, showError, load };
}
