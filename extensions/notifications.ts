import { sessionSecretMask } from '@devastion/lib/permissions';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// Short runs end while you are still looking at the terminal.
const minimumRunMs = 10_000;

// Control characters and `;` would end or split the escape sequence.
function clean(text: string, length: number) {
  return Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f || character === ';' ? ' ' : character;
  })
    .join('')
    .slice(0, length);
}

export function notificationSequence(
  title: string,
  body: string,
  env: NodeJS.ProcessEnv,
): string {
  const heading = clean(title, 80);
  const text = clean(body, 200);
  const sequence = env['KITTY_WINDOW_ID']
    ? `\u001b]99;i=1:d=0;${heading}\u001b\\\u001b]99;i=1:p=body;${text}\u001b\\`
    : `\u001b]777;notify;${heading};${text}\u0007`;
  return env['TMUX']
    ? `\u001bPtmux;${sequence.replaceAll('\u001b', '\u001b\u001b')}\u001b\\`
    : sequence;
}

function send(body: string) {
  process.stdout.write(notificationSequence('Agent', body, process.env));
}

export default function notifications(pi: ExtensionAPI) {
  let startedAt: number | undefined;
  pi.on('agent_start', () => {
    startedAt ??= Date.now();
  });
  pi.on('agent_settled', (event, ctx) => {
    const started = startedAt;
    startedAt = undefined;
    if (
      ctx.mode !== 'tui' ||
      started === undefined ||
      Date.now() - started < minimumRunMs
    ) {
      return;
    }
    send(event.aborted ? 'Run stopped' : 'Ready for input');
  });
  pi.on('ui_prompt_start', (event, ctx) => {
    // Prompts you opened yourself while idle need no notification.
    if (ctx.mode !== 'tui' || ctx.isIdle()) {
      return;
    }
    send(
      event.title
        ? `Waiting: ${sessionSecretMask(pi.events).mask(event.title)}`
        : 'Waiting for your answer',
    );
  });
}
