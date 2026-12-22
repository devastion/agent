import {
  AssistantMessageComponent,
  createEventBus,
  initTheme,
} from '@earendil-works/pi-coding-agent';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { installMask, sessionMask } from '@devastion/lib';
import { cleanText } from '@devastion/lib/ui';
import { expect, test, vi } from 'vite-plus/test';
import { ActionMenu } from '@devastion/lib/ui';
import { cellMenu } from '../../extensions/editor/actions.ts';
import { actionsFor } from '../../extensions/editor/actions.ts';
import { cellsFor } from '../../extensions/editor/cells.ts';
import { clipboard } from '../../extensions/editor/clipboard.ts';
import { Keys, Registers } from '../../extensions/editor/keys.ts';
import { installLiveCells } from '../../extensions/editor/live-cells.ts';
import { createTranscript } from '../../extensions/editor/transcript.ts';
import type { Block, Message } from '../../extensions/editor/transcript.ts';
import { theme } from '../../lib/tests/ui/harness.ts';

test('multiplies operator counts and keeps an uppercase register for append', () => {
  const keys = new Keys();
  const commands = '"A2d3w'.split('').flatMap((key) => keys.feed(key) ?? []);
  expect(commands).toEqual([
    { count: 6, counted: true, key: 'w', operator: 'd', register: 'A' },
  ]);
  const registers = new Registers();
  registers.write({ shape: 'char', parts: ['before'] }, 'a');
  registers.write({ shape: 'char', parts: [' after'] }, commands[0]?.register);
  registers.write({ shape: 'char', parts: ['clipboard'] }, '+');
  expect(registers.read()).toEqual({ shape: 'char', parts: ['before after'] });
  expect(registers.read('a')).toEqual(registers.read());
});

test('rejects clipboard writes above 1 MiB', async () => {
  const notify = vi.fn();
  const clip = clipboard(notify);
  await expect(
    clip.write({ shape: 'char', parts: ['é'.repeat(524_289)] }),
  ).resolves.toBe(false);
  expect(notify).toHaveBeenCalledWith('Local text clipboard unavailable.');
});

function saved(id: string, message: Message): SessionEntry {
  return {
    type: 'message',
    id,
    parentId: null,
    timestamp: '2026-01-01T00:00:00Z',
    message,
  };
}

function assistant(
  args: Record<string, string>,
): Extract<Message, { role: 'assistant' }> {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'tool1', name: 'bash', arguments: args }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'test',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'toolUse',
    timestamp: 2,
  };
}

test('masks saved text, live messages, tool inputs and partial output before actions use them', () => {
  const value = 'fixture-value-987234';
  const events = createEventBus();
  const masking = installMask(events);
  events.emit('secretify:register', { values: [value] });
  try {
    const transcript = createTranscript(sessionMask(events).mask);
    const blocks = transcript(
      [
        saved('message', {
          role: 'user',
          content: `Saved: ${value}`,
          timestamp: 1,
        }),
        saved(
          'tool-call',
          assistant({
            command: `echo ${value}`,
            token: value,
            nested: 'password="fixture"',
          }),
        ),
      ],
      [{ role: 'user', content: `Live: ${value}`, timestamp: 3 }],
      [
        {
          id: 'tool1',
          name: 'bash',
          result: { content: [{ type: 'text', text: `Output: ${value}` }] },
        },
      ],
    );
    expect(blocks).toHaveLength(3);
    expect(JSON.stringify(blocks)).not.toContain(value);
    const running = blocks.find((block) => block.tool);
    expect(running?.tool?.command).toContain('[REDACTED:');
    expect(JSON.parse(running?.tool?.input ?? 'null')).toMatchObject({
      token: '[REDACTED:SECRET]',
    });
    const output = vi.fn();
    for (const cell of blocks.flatMap(cellsFor)) {
      const actions = actionsFor(cell, {
        cwd: process.cwd(),
        copy: output,
        insert: output,
        edit: output,
      });
      expect(new Set(actions.map(({ key }) => key)).size).toBe(actions.length);
      expect(JSON.stringify(cell)).not.toContain(value);
      expect(actions.some(({ key }) => key === 'r' || key === 'R')).toBe(false);
      for (const action of actions) {
        action.run();
      }
    }
    expect(output).toHaveBeenCalled();
    expect(JSON.stringify(output.mock.calls)).not.toContain(value);
  } finally {
    masking.close();
  }
});

test('drops JSON input when it cannot be serialized', () => {
  const transcript = createTranscript();
  const args = { command: 'echo hello' };
  Object.assign(args, { self: args });
  const result = transcript(
    [saved('tool-call', assistant(args))],
    [],
    [{ id: 'tool1', name: 'bash', result: undefined }],
  );
  expect(result[0]?.tool?.input).toBeUndefined();
});

test('exports Markdown, TSV and CSV and only offers patch actions for a file header', () => {
  const text = '| Name | Value |\n| --- | --- |\n| A | B,C |';
  const block: Block = {
    id: 'message',
    role: 'assistant',
    label: 'Assistant',
    text,
    foldable: false,
  };
  const cell = cellsFor(block).find(({ kind }) => kind === 'table');
  if (!cell) {
    throw new Error('Expected a table cell');
  }
  const copy = vi.fn();
  const handlers = { cwd: process.cwd(), copy, insert: vi.fn(), edit: vi.fn() };
  const actions = actionsFor(cell, handlers);
  for (const key of ['m', 't', 'c', 'A']) {
    actions.find((action) => action.key === key)?.run();
  }
  expect(copy.mock.calls).toEqual([
    [text],
    ['Name\tValue\nA\tB,C'],
    ['Name,Value\r\nA,"B,C"'],
    [text],
  ]);
  for (const [header, offered] of [
    ['+++ b/file.ts', true],
    ['+++ /dev/null', false],
  ] as const) {
    const patch = {
      ...block,
      text: `\u0060\u0060\u0060diff\n--- a/file.ts\n${header}\n\u0060\u0060\u0060`,
    };
    const code = cellsFor(patch).find(({ kind }) => kind === 'code');
    if (!code) {
      throw new Error('Expected a patch cell');
    }
    const keys = new Set(actionsFor(code, handlers).map(({ key }) => key));
    expect(keys.has('d')).toBe(offered);
    expect(keys.has('f')).toBe(offered);
  }
});

test('reuses masked history until the mask changes and always masks live updates', () => {
  const token = 'fixture-value-456789';
  let version = 0;
  let secret = '';
  const mask = vi.fn((text: string) =>
    secret ? text.replaceAll(secret, '[REDACTED:EXACT]') : text,
  );
  const transcript = createTranscript(mask, () => version);
  const entries = [
    saved('saved', { role: 'user', content: token.repeat(2000), timestamp: 1 }),
    saved('tool-call', assistant({ command: `echo ${token}` })),
    saved('tool-result', {
      role: 'toolResult',
      toolCallId: 'tool1',
      toolName: 'bash',
      content: [{ type: 'text', text: token }],
      timestamp: 3,
      isError: false,
    }),
  ];
  const first = transcript(entries, [], []);
  mask.mockClear();
  const second = transcript(entries, [], []);
  expect(mask).not.toHaveBeenCalled();
  expect(second[0]).toBe(first[0]);
  expect(second[1]).toBe(first[1]);
  secret = token;
  version++;
  const refreshed = transcript(
    entries,
    [{ role: 'user', content: token, timestamp: 4 }],
    [],
  );
  expect(mask).toHaveBeenCalled();
  expect(JSON.stringify(refreshed)).not.toContain(token);
});

test('refreshes the open cell browser previews and filter after masking', () => {
  initTheme('dark', false);
  const token = 'fixture-value-456789';
  const events = createEventBus();
  const masking = installMask(events);
  try {
    let revision = 0;
    const transcript = createTranscript(
      sessionMask(events).mask,
      () => revision,
    );
    const entries = [
      saved('message', { role: 'user', content: token, timestamp: 1 }),
    ];
    let blocks = transcript(entries, [], []);
    const copy = vi.fn();
    const cells = cellMenu(() => blocks, {
      cwd: process.cwd(),
      copy,
      insert: vi.fn(),
      edit: vi.fn(),
    });
    const menu = new ActionMenu({
      items: () => cells.items(),
      close: vi.fn(),
      height: () => 24,
      mask: sessionMask(events).mask,
      theme: () => theme,
    });
    menu.handleInput('/');
    menu.handleInput(token);
    menu.handleInput('\r');
    expect(menu.render(100).slice(1, -1).join()).toContain(token);
    events.emit('secretify:register', { values: [token] });
    revision++;
    blocks = transcript(entries, [], []);
    expect(menu.render(100).join()).not.toContain(token);
    expect(menu.render(100).slice(1, -1).join()).toContain(
      'No matching commands',
    );
    menu.handleInput('y');
    expect(copy).not.toHaveBeenCalled();
    menu.handleInput('/');
    menu.handleInput('\u001b');
    const previews = menu.render(100).slice(1, -1).join();
    expect(previews).toContain('[REDACTED:');
    expect(previews).not.toContain(token);
    menu.handleInput('y');
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('[REDACTED:'));
  } finally {
    masking.close();
  }
});

test('offers live code actions on answer fences only, even when thinking repeats the code', () => {
  initTheme('dark', false);
  const text = '```sh\necho answer\n```';
  const message: Extract<Message, { role: 'assistant' }> = {
    ...assistant({}),
    content: [
      { type: 'thinking', thinking: text },
      { type: 'text', text },
    ],
    stopReason: 'stop',
  };
  const run = vi.fn();
  const restore = installLiveCells({
    enabled: () => true,
    resolve: () => ({
      id: 'assistant:2',
      role: 'assistant',
      label: 'Assistant',
      text,
      foldable: false,
    }),
    duration: () => undefined,
    paint: (value) => value,
    redraw: vi.fn(),
    run,
  });
  try {
    const component = new AssistantMessageComponent(message);
    const width = 100;
    const rows = component.render(width).map(cleanText);
    const thinking = rows.findIndex((row) => row.includes('echo answer'));
    const answer = rows.findLastIndex((row) => row.includes('echo answer'));
    expect(thinking).toBeGreaterThanOrEqual(0);
    expect(answer).toBeGreaterThan(thinking);
    const mouse = (y: number, x: number, click = false) =>
      component.handleMouse({
        type: click ? 'click' : 'move',
        button: click ? 'left' : 'none',
        x,
        y,
        screenX: x,
        screenY: y,
        width,
        height: rows.length,
        alt: false,
        ctrl: false,
        shift: false,
      });
    mouse(thinking, 3);
    expect(component.render(width).join()).not.toContain('[Copy]');
    mouse(answer, 3);
    const rail = component.render(width).map(cleanText);
    const y = rail.findIndex((row) => row.includes('[Copy]'));
    expect(y).toBeGreaterThan(thinking);
    mouse(y, rail[y]?.indexOf('[Copy]') ?? -1, true);
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'code', text: 'echo answer' }),
      'y',
      expect.any(Function),
    );
  } finally {
    restore();
  }
});

test('keeps the full assistant line when the duration needs its own row', () => {
  initTheme('dark', false);
  const text = 'Keep every letter on this line.';
  const message: Extract<Message, { role: 'assistant' }> = {
    ...assistant({}),
    content: [{ type: 'text', text }],
    stopReason: 'stop',
  };
  const component = new AssistantMessageComponent(message);
  const width = text.length + 2;
  const original = component.render(width).map(cleanText);
  expect(original.some((row) => row.includes(text))).toBe(true);
  const restore = installLiveCells({
    enabled: () => true,
    resolve: () => undefined,
    duration: () => '· 12.34s',
    paint: (value) => value,
    redraw: vi.fn(),
    run: vi.fn(),
  });
  try {
    const rows = new AssistantMessageComponent(message)
      .render(width)
      .map(cleanText);
    expect(rows.slice(0, -1)).toEqual(original);
    expect(rows.at(-1)?.trim()).toBe('· 12.34s');
  } finally {
    restore();
  }
});

test.for([
  { width: 10, text: '界', layout: 'separate' },
  { width: 12, text: '界', layout: 'inline' },
  { width: 6, text: 'A narrow terminal', layout: 'hidden' },
])(
  'keeps assistant text when the duration layout is $layout',
  ({ width, text, layout }) => {
    initTheme('dark', false);
    const duration = '· 12.34s';
    const message: Extract<Message, { role: 'assistant' }> = {
      ...assistant({}),
      content: [{ type: 'text', text }],
      stopReason: 'stop',
    };
    const original = new AssistantMessageComponent(message)
      .render(width)
      .map(cleanText);
    const restore = installLiveCells({
      enabled: () => true,
      resolve: () => undefined,
      duration: () => duration,
      paint: (value) => value,
      redraw: vi.fn(),
      run: vi.fn(),
    });
    try {
      const rows = new AssistantMessageComponent(message)
        .render(width)
        .map(cleanText);
      if (layout === 'hidden') {
        expect(rows).toEqual(original);
      } else if (layout === 'separate') {
        expect(rows.slice(0, -1)).toEqual(original);
        expect(rows.at(-1)?.trim()).toBe(duration);
      } else {
        expect(rows.slice(0, -1)).toEqual(original.slice(0, -1));
        expect(rows.at(-1)?.trim()).toBe(`${text} ${duration}`);
        expect(visibleWidth(rows.at(-1) ?? '')).toBe(width);
      }
    } finally {
      restore();
    }
  },
);

test('copies literal tabs in source, fenced source, and patches', () => {
  const text = '+++ b/Makefile\n+\tmake build';
  const fenced = `\`\`\`diff\n${text}\n\`\`\``;
  const block: Block = {
    id: 'tabbed-patch',
    role: 'assistant',
    label: 'Assistant',
    text: fenced,
    foldable: false,
  };
  const cell = cellsFor(block).find((candidate) => candidate.kind === 'code');
  if (!cell) {
    throw new Error('Expected the diff code cell');
  }
  const copy = vi.fn();
  const actions = actionsFor(cell, {
    cwd: process.cwd(),
    copy,
    insert: vi.fn(),
    edit: vi.fn(),
  });
  for (const key of ['y', 'm', 'd']) {
    actions.find((action) => action.key === key)?.run();
  }
  expect(copy.mock.calls).toEqual([[text], [fenced], [text]]);
});
