import { isSshRouted } from '@devastion/lib/events';
import { sessionSecretMask } from '@devastion/lib/permissions';
import type { Sandbox } from '@devastion/lib/permissions';
import {
  displayLabel,
  linesComponent,
  openListPanel,
  renderToolText,
  renderToolTitle,
} from '@devastion/lib/ui';
import {
  createLocalBashOperations,
  truncateTail,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { JobStore } from './job-runner.ts';
import type { Job } from './job-runner.ts';
import type { OverlayHost, Tone } from '@devastion/lib/ui';

interface JobRow {
  readonly id: number;
  readonly command: string;
  readonly state: 'running' | 'exited' | 'failed' | 'stopped';
  readonly detail: string;
}

interface JobSource {
  rows(): ReadonlyArray<JobRow>;
  output(id: number): string;
  stop(id: number): void;

  onChange(listener: () => void): () => void;
}

const tones = {
  running: 'accent',
  exited: 'success',
  failed: 'error',
  stopped: 'muted',
} as const satisfies Record<JobRow['state'], Tone>;

async function openJobPanel(
  host: OverlayHost,
  source: JobSource,
): Promise<void> {
  await openListPanel(host, {
    title: 'Jobs',
    empty: 'No background jobs',
    textTitle: 'Output',
    noText: 'No output yet',
    startsAt: 'end',
    rows: () =>
      source.rows().map((job) => ({
        ...job,
        label: job.command,
        tone: tones[job.state],
      })),
    text: ({ id }) => source.output(id),
    actions: ({ state }) =>
      state === 'running'
        ? [
            {
              key: 'x',
              hint: 'stop',
              run: (id) => {
                source.stop(id);
                return undefined;
              },
            },
          ]
        : [],
    onChange: (listener) => source.onChange(listener),
  });
}

const key = 'agent.jobs';
const messageType = 'agent.job';
const defaultLines = 50;
const defaultWait = 60;

const settleMs = 1000;
const previewLines = 10;

const parameters = Type.Object({
  action: Type.Enum(['start', 'read', 'wait', 'stop'], { type: 'string' }),
  command: Type.Optional(
    Type.String({ minLength: 1, description: 'Bash command for start.' }),
  ),
  wakeOn: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description:
        'With start: also wake you once when a line contains this exact text.',
    }),
  ),
  id: Type.Optional(
    Type.Integer({ minimum: 1, description: 'Job for read, wait and stop.' }),
  ),
  seconds: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 600,
      description: `Longest wait. Default ${defaultWait}.`,
    }),
  ),
  lines: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 2000,
      description: `Last output lines to return. Default ${defaultLines}.`,
    }),
  ),
});

const networkParameter = {
  network: Type.Optional(
    Type.Boolean({
      description: 'With start: request network access for the whole job.',
    }),
  ),
};

function elapsed(job: Job): string {
  const seconds = Math.round(
    ((job.endedAt ?? Date.now()) - job.startedAt) / 1000,
  );
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

function describeState(job: Job): string {
  const { state } = job;
  switch (state.kind) {
    case 'running':
      return `running for ${elapsed(job)}`;
    case 'exited':
      return `exited with code ${state.code ?? 'unknown'} after ${elapsed(job)}`;
    case 'failed':
      return `failed after ${elapsed(job)}: ${state.reason}`;
    case 'stopped':
      return `stopped after ${elapsed(job)}`;
  }
}

function rowState({ state }: Job): JobRow['state'] {
  return state.kind === 'exited' && state.code !== 0 ? 'failed' : state.kind;
}

export default function jobs(pi: ExtensionAPI, sandbox?: Sandbox): void {
  const mask = (text: string) => sessionSecretMask(pi.events).mask(text);
  const label = (job: Job) => displayLabel(mask(job.command)).slice(0, 120);
  let ui: ExtensionContext['ui'] | undefined;

  const store = new JobStore((job, reason) => {
    const news =
      reason === 'matched'
        ? `printed the text you watch for: ${JSON.stringify(mask(job.wakeOn ?? ''))}`
        : describeState(job);
    pi.sendMessage(
      {
        customType: messageType,
        display: true,
        content: mask(
          `Background job ${job.id} (${label(job)}) ${news}. Use the jobs tool to read its output.`,
        ),
      },
      { triggerTurn: true, deliverAs: 'steer' },
    );
  });
  const refresh = () => {
    const running = store
      .list()
      .filter(({ state }) => state.kind === 'running').length;
    ui?.setStatus(
      key,
      running ? `${running} job${running > 1 ? 's' : ''}` : undefined,
    );
  };
  store.onChange(refresh);

  function report(job: Job, lines = defaultLines): string {
    const heading = `Job ${job.id} (${label(job)}): ${describeState(job)}.`;
    const { content, truncated } = truncateTail(mask(job.output()).trimEnd(), {
      maxLines: lines,
    });
    const note = truncated ? '\n[Earlier output left out]' : '';
    return mask(`${heading}${note}\n${content || '(no output)'}`);
  }

  function shell(context: ExtensionContext, network: boolean) {
    return (onStart: () => void) => {
      if (sandbox) {
        return sandbox.shell(context, network, onStart);
      }
      const { shellPath } = pi.getSettings();
      const local = createLocalBashOperations(
        shellPath === undefined ? {} : { shellPath },
      );
      onStart();
      return local;
    };
  }

  pi.on('session_start', (_event, context) => {
    ui = context.ui;
  });
  pi.on('session_shutdown', async () => {
    await store.close();
    ui?.setStatus(key, undefined);
    ui = undefined;
  });

  pi.registerTool({
    name: 'jobs',
    label: 'Jobs',
    promptSnippet: 'Run servers, watchers and long commands in the background',
    description:
      'Run a Bash command in the background, such as a server, a watcher or a slow build. start returns at once, and a message wakes you when the job ends, so do not poll. read returns recent output, or lists all jobs without an ID. wait blocks until the job ends or prints its wakeOn text. All jobs stop when the session closes.',
    parameters: sandbox
      ? Type.Object({ ...parameters.properties, ...networkParameter })
      : parameters,
    async execute(_id, args, signal, _update, context) {
      async function run(): Promise<string> {
        if (args.action === 'start') {
          if (!args.command) {
            throw new Error('Provide a command to start.');
          }
          if (isSshRouted(pi.events)) {
            throw new Error('Jobs are unavailable for SSH-routed workspaces.');
          }
          const { shellCommandPrefix: prefix } = pi.getSettings();
          const { id } = await store.start({
            command: args.command,
            script: prefix ? `${prefix}\n${args.command}` : args.command,
            cwd: context.cwd,
            wakeOn: args.wakeOn,
            signal,
            shell: shell(context, 'network' in args && args.network === true),
          });
          const job = await store.wait(id, settleMs, signal);
          const once = context.mode === 'print' || context.mode === 'json';
          return (
            report(job, args.lines) +
            (once && job.state.kind === 'running'
              ? '\nThis session ends with your reply and stops the job. Use wait if you need its result.'
              : '')
          );
        }
        if (args.id === undefined) {
          if (args.action !== 'read') {
            throw new Error(`Provide the ID of the job to ${args.action}.`);
          }
          return (
            store
              .list()
              .map(
                (job) =>
                  `Job ${job.id} (${label(job)}): ${describeState(job)}.`,
              )
              .join('\n') || 'No background jobs.'
          );
        }
        switch (args.action) {
          case 'read':
            return report(store.get(args.id), args.lines);
          case 'wait':
            return report(
              await store.wait(
                args.id,
                (args.seconds ?? defaultWait) * 1000,
                signal,
              ),
              args.lines,
            );
          case 'stop':
            return report(await store.stop(args.id), args.lines);
        }
      }
      return {
        content: [{ type: 'text', text: mask(await run()) }],
        details: undefined,
      };
    },
    renderCall: ({ action, command, id }, theme) =>
      linesComponent((width) =>
        renderToolTitle(
          theme,
          'Jobs',
          displayLabel(mask([action, command ?? id].filter(Boolean).join(' '))),
          width,
        ),
      ),
    renderResult({ content }, { expanded }, theme, { isError }) {
      const text = content
        .map((item) => (item.type === 'text' ? item.text : ''))
        .join('\n');
      const [heading = '', ...output] = text.split('\n');
      const shown = expanded || isError ? output : output.slice(-previewLines);
      return renderToolText(
        theme,
        [{ type: 'text', text: [heading, ...shown].join('\n') }],
        isError,
      );
    },
  });

  pi.registerCommand('jobs', {
    description: 'Watch and stop background jobs',
    async handler(_, context) {
      if (context.mode !== 'tui' || !context.hasUI) {
        return;
      }
      await openJobPanel(context, {
        rows: () =>
          store.list().map((job) => ({
            id: job.id,
            command: label(job),
            state: rowState(job),
            detail:
              job.state.kind === 'exited'
                ? `exit ${job.state.code ?? '?'}, ${elapsed(job)}`
                : `${job.state.kind} ${elapsed(job)}`,
          })),
        output: (id) => mask(store.get(id).output()),
        stop(id) {
          const job = store.get(id);
          if (job.state.kind !== 'running') {
            return;
          }
          void store.stop(id).then(() =>
            pi.sendMessage(
              {
                customType: messageType,
                display: true,
                content: mask(
                  `The user stopped background job ${id} (${label(job)}).`,
                ),
              },
              { triggerTurn: false },
            ),
          );
        },
        onChange: (listener) => store.onChange(listener),
      });
    },
  });
}
