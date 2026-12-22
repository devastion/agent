import { sessionMask } from '@devastion/lib';
import { choose, displayLabel } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { Check } from 'typebox/value';

const states = ['pending', 'running', 'completed', 'cancelled'] as const;
const state = Type.Union([
  Type.Literal(states[0]),
  Type.Literal(states[1]),
  Type.Literal(states[2]),
  Type.Literal(states[3]),
]);
const title = Type.String({ minLength: 1, maxLength: 240 });
const snapshot = Type.Object({
  version: Type.Literal(1),
  tasks: Type.Array(
    Type.Object({ id: Type.Integer({ minimum: 1 }), title, state }),
  ),
});
type Task = Static<typeof snapshot>['tasks'][number];
const key = 'agent.tasks';

export function readTasks(
  context: Pick<ExtensionContext, 'sessionManager'>,
): Array<Task> {
  const entry = context.sessionManager
    .getBranch()
    .findLast((item) => item.type === 'custom' && item.customType === key);
  return entry?.type === 'custom' && Check(snapshot, entry.data)
    ? entry.data.tasks
    : [];
}

function refresh(context: ExtensionContext, items = readTasks(context)) {
  const active = items.filter((item) => item.state !== 'cancelled');
  const done = active.filter((item) => item.state === 'completed').length;
  context.ui.setStatus(
    key,
    active.length ? `Tasks ${done}/${active.length}` : undefined,
  );
}

export default function tasks(pi: ExtensionAPI) {
  const mask = (text: string) =>
    displayLabel(sessionMask(pi.events).mask(text)).slice(0, 240);
  function save(context: ExtensionContext, items: Array<Task>) {
    pi.appendEntry(key, { version: 1, tasks: items });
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
      'List tasks with {}. Create with title and optional state. Supply id to change title or state, including completed or cancelled.',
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
  });
  pi.registerCommand('tasks', {
    description: 'View and update tasks on this branch',
    async handler(_, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        return;
      }
      while (true) {
        const items = readTasks(ctx);
        const index = await choose(ctx, 'Tasks', [
          ...items.map((t) => `${t.id}. [${t.state}] ${mask(t.title)}`),
          'Add task',
        ]);
        if (index === undefined) {
          return;
        }
        const task = items[index];
        if (task) {
          const selection = await choose(ctx, mask(task.title), [...states]);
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
