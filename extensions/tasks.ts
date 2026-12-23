import { sessionSecretMask } from '@devastion/lib/permissions';
import {
  chooseOptionIndex,
  displayLabel,
  linesComponent,
  fit,
  glyphs,
  indentedLines,
  styles,
  renderToolText,
  renderToolTitle,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { getKeybindings } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { Check } from 'typebox/value';

const legacyStates = ['pending', 'running', 'completed', 'cancelled'] as const;
const states = [
  'pending',
  'running',
  'parked',
  'completed',
  'cancelled',
] as const;

const legacyState = Type.Enum([...legacyStates], { type: 'string' });
const state = Type.Enum([...states], { type: 'string' });
const title = Type.String({ minLength: 1, maxLength: 240 });
const task = Type.Object({ id: Type.Integer({ minimum: 1 }), title, state });
const legacySnapshot = Type.Object({
  version: Type.Literal(1),
  tasks: Type.Array(
    Type.Object({
      id: Type.Integer({ minimum: 1 }),
      title,
      state: legacyState,
    }),
  ),
});
const snapshot = Type.Object({
  version: Type.Literal(2),
  tasks: Type.Array(task),
});
type Task = Static<typeof snapshot>['tasks'][number];
const key = 'agent.tasks';

export function readTasks(
  context: Pick<ExtensionContext, 'sessionManager'>,
): Array<Task> {
  const entry = context.sessionManager
    .getBranch()
    .findLast((item) => item.type === 'custom' && item.customType === key);
  if (entry?.type !== 'custom') {
    return [];
  }
  if (Check(snapshot, entry.data)) {
    return entry.data.tasks;
  }
  return Check(legacySnapshot, entry.data) ? entry.data.tasks : [];
}

function refresh(context: ExtensionContext, items = readTasks(context)) {
  const active = items.filter(
    (item) => item.state !== 'cancelled' && item.state !== 'parked',
  );
  const done = active.filter((item) => item.state === 'completed').length;
  const parked = items.filter((item) => item.state === 'parked').length;
  context.ui.setStatus(
    key,
    active.length || parked
      ? `Tasks ${done}/${active.length}${parked ? ` · ${parked} parked` : ''}`
      : undefined,
  );
}

const collapsedTasks = 10;

function renderTaskList(
  theme: Theme,
  tasks: ReadonlyArray<Task>,
  width: number,
  expanded = false,
): Array<string> {
  if (width <= 0) {
    return [];
  }
  const s = styles(theme);
  const g = glyphs();
  const active = tasks.filter(
    ({ state }) => state !== 'cancelled' && state !== 'parked',
  );
  const parked = tasks.filter(({ state }) => state === 'parked').length;
  const done = active.filter(({ state }) => state === 'completed').length;
  const heading = renderToolTitle(
    theme,
    'Tasks',
    tasks.length
      ? `${done}/${active.length}${parked ? `, ${parked} parked` : ''}`
      : 'none yet',
    width,
  );
  const limit = expanded ? tasks.length : collapsedTasks;
  const open = tasks.findIndex(
    ({ state }) => state === 'pending' || state === 'running',
  );

  const first = Math.max(
    0,
    Math.min((open < 0 ? tasks.length : open) - 1, tasks.length - limit),
  );
  const rows = tasks.slice(first, first + limit).flatMap(({ title, state }) => {
    const box = {
      pending: g.box.off,
      running: `[${g.marker}]`,
      parked: '[=]',
      completed: g.box.on,
      cancelled: '[-]',
    }[state];
    const tone = {
      pending: 'text',
      running: 'accent',
      parked: 'warning',
      completed: 'muted',
      cancelled: 'dim',
    } as const;
    return indentedLines(displayLabel(title), width, `${box} `, '    ').map(
      (line) => s.tone(tone[state], line),
    );
  });
  const hidden = tasks.length - Math.min(limit, tasks.length);
  const key = getKeybindings().getKeys('app.tools.expand')[0];
  return [
    ...heading,
    ...rows,
    ...(hidden
      ? [
          fit(
            s.meta(`+${hidden} more${key ? ` (${key} to expand)` : ''}`),
            width,
          ),
        ]
      : []),
  ];
}

export default function tasks(pi: ExtensionAPI) {
  const mask = (text: string) =>
    displayLabel(sessionSecretMask(pi.events).mask(text)).slice(0, 240);
  function save(context: ExtensionContext, items: Array<Task>) {
    pi.appendEntry(key, { version: 2, tasks: items });
    refresh(context, items);
  }
  pi.on('session_start', (_, ctx) => refresh(ctx));
  pi.on('session_tree', (_, ctx) => refresh(ctx));
  pi.on('session_shutdown', (_, ctx) => ctx.ui.setStatus(key, undefined));
  pi.registerTool({
    name: 'tasks',
    label: 'Tasks',
    promptSnippet: 'Track progress on multi-step work in this session branch',
    executionMode: 'sequential',
    description:
      'List tasks with {}. Create with title and optional state; supply id to update. Set parked to pause or pending/running to resume.',
    parameters: Type.Object({
      id: Type.Optional(Type.Integer({ minimum: 1 })),
      title: Type.Optional(title),
      state: Type.Optional(state),
    }),
    async execute(_id, args, _signal, _update, context) {
      const items = readTasks(context);
      const label = args.title === undefined ? undefined : mask(args.title);
      if (label === '') {
        throw new Error('Provide a nonblank task title.');
      }
      let next = items;
      if (args.id !== undefined) {
        if (!items.some((item) => item.id === args.id)) {
          throw new Error('Unknown task ID.');
        }
        next = items.map((item) =>
          item.id === args.id
            ? {
                ...item,
                title: label ?? item.title,
                state: args.state ?? item.state,
              }
            : item,
        );
      } else if (label) {
        next = [
          ...items,
          {
            id: items.length + 1,
            title: label,
            state: args.state ?? 'pending',
          },
        ];
      } else if (args.state) {
        throw new Error('Provide a task ID or title.');
      }
      if (next !== items) {
        save(context, next);
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(next) }],
        details: next,
      };
    },

    renderCall: (_args, theme, { isPartial, isError }) =>
      linesComponent((width) =>
        isPartial || isError ? renderToolTitle(theme, 'Tasks', '', width) : [],
      ),
    renderResult({ content, details }, { expanded }, theme, { isError }) {
      if (isError || !Check(snapshot.properties.tasks, details)) {
        return renderToolText(theme, content, isError);
      }
      return linesComponent((width) =>
        renderTaskList(theme, details, width, expanded),
      );
    },
  });
  pi.registerCommand('tasks', {
    description: 'View and update tasks on this branch',
    async handler(_, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        return;
      }
      while (true) {
        const items = readTasks(ctx);
        const index = await chooseOptionIndex(ctx, 'Tasks', [
          ...items.map((t) => `${t.id}. [${t.state}] ${mask(t.title)}`),
          'Add task',
        ]);
        if (index === undefined) {
          return;
        }
        const task = items[index];
        if (task) {
          const selection = await chooseOptionIndex(ctx, mask(task.title), [
            ...states,
          ]);
          const selected =
            selection === undefined ? undefined : states[selection];
          if (selected) {
            save(
              ctx,
              readTasks(ctx).map((t) =>
                t.id === task.id ? { ...t, state: selected } : t,
              ),
            );
          }
        } else {
          const text = mask((await ctx.ui.input('New task')) ?? '');
          const current = readTasks(ctx);
          if (text) {
            save(ctx, [
              ...current,
              {
                id: current.length + 1,
                title: text,
                state: 'pending',
              },
            ]);
          }
        }
      }
    },
  });
}
