import { describe, expect, it } from 'vite-plus/test';
import { notificationSequence } from '../extensions/notifications.ts';

describe('notificationSequence', () => {
  it('uses OSC 777 by default', () => {
    expect(notificationSequence('Agent', 'Ready', {})).toBe(
      '\u001b]777;notify;Agent;Ready\u0007',
    );
  });

  it('uses OSC 99 in Kitty', () => {
    expect(
      notificationSequence('Agent', 'Ready', { KITTY_WINDOW_ID: '1' }),
    ).toBe('\u001b]99;i=1:d=0;Agent\u001b\\\u001b]99;i=1:p=body;Ready\u001b\\');
  });

  it('wraps the sequence for tmux', () => {
    expect(notificationSequence('Agent', 'Ready', { TMUX: '/tmp/tmux' })).toBe(
      '\u001bPtmux;\u001b\u001b]777;notify;Agent;Ready\u0007\u001b\\',
    );
  });

  it('removes separators and control characters', () => {
    expect(notificationSequence('A;b', 'x\u0007y;z\u001b]0', {})).toBe(
      '\u001b]777;notify;A b;x y z ]0\u0007',
    );
  });

  it('limits the body length', () => {
    const sequence = notificationSequence('Agent', 'x'.repeat(500), {});
    expect(sequence).toBe(`\u001b]777;notify;Agent;${'x'.repeat(200)}\u0007`);
  });
});
