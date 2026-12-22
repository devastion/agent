import { recordAction } from '@devastion/telemetry';
import {
  errorMessage,
  installWorkspaceTrust,
  isTrustedWorkspace,
} from '@devastion/lib';
import {
  changeProjectSkills,
  fetchSkillSource,
  listProjectSkills,
  matchSkill,
  parseSkillCommand,
  parseSkillSource,
  projectSkillDirectory,
  searchSkillCatalog,
  skillCommands,
  stageProjectSkills,
} from './project.ts';
import type {
  ProjectSkill,
  SkillChange,
  SkillReference,
  StagedSkill,
} from './project.ts';
import { displayLabel, openSkillBrowser } from '@devastion/lib/ui';
import type { SkillBrowser, SkillBrowserPage } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from '@earendil-works/pi-coding-agent';

const compact = new Intl.NumberFormat('en', { notation: 'compact' });
const label = {
  managed: 'Managed',
  local: 'Local',
  missing: 'Missing',
} as const;

const operationLabels = {
  install: { done: 'Installed', action: 'skill_install' },
  update: { done: 'Updated', action: 'skill_update' },
  remove: { done: 'Removed', action: 'skill_remove' },
} as const;

function errorLabel(error: unknown) {
  return displayLabel(errorMessage(error));
}

function offline() {
  return /^(1|true|yes)$/iu.test(process.env['PI_OFFLINE'] ?? '');
}

function assertWritable(ctx: ExtensionCommandContext) {
  if (!isTrustedWorkspace(ctx)) {
    throw new Error('Trust this project in Pi before changing its skills.');
  }
}

function assertOnline() {
  if (offline()) {
    throw new Error(
      'Pi is offline. Start it with network access to search or fetch skills.',
    );
  }
}

function release(
  resource: { dispose(): Promise<void> },
  ctx: ExtensionCommandContext,
) {
  void resource
    .dispose()
    .catch((error: unknown) => ctx.ui.notify(errorLabel(error), 'warning'));
}

function workflow(ctx: ExtensionCommandContext, browser: SkillBrowser) {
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

  let saving: Promise<unknown> | undefined;

  function commit(
    changes: Array<SkillChange>,
    skipped: Array<string>,
    failed: Array<string>,
  ) {
    const working: SkillBrowserPage = {
      title: 'Saving project skills',
      summary: 'Applying the reviewed changes…',
      locked: true,
    };
    browser.push(working);
    // One batch can install some skills and update others.
    const operations = new Map(
      changes.map((change) => [
        change.kind === 'install' ? change.staged.name : change.previous.name,
        change.kind === 'remove'
          ? operationLabels.remove
          : change.previous
            ? operationLabels.update
            : operationLabels.install,
      ]),
    );
    const record = (name: string, result: 'success' | 'error') => {
      const operation = operations.get(name);
      if (operation) {
        recordAction(ctx, operation.action, result);
      }
    };
    async function apply() {
      assertWritable(ctx);
      return changeProjectSkills(ctx.cwd, changes);
    }
    const operation = apply();
    saving = operation;
    void operation
      .then((result) => {
        for (const name of result.changed) {
          record(name, 'success');
        }
        for (const { name } of result.failed) {
          record(name, 'error');
        }
        if (!browser.current(working)) {
          return;
        }
        const canReload = result.changed.length > 0 && ctx.isIdle();
        browser.reset({
          title: 'Project skills',
          summary:
            result.changed.length && !canReload
              ? 'Run /reload when Pi is idle.'
              : undefined,
          text: [
            ...result.changed.map(
              (name) => `${operations.get(name)?.done} ${name}`,
            ),
            ...skipped.map((reason) => `Skipped ${reason}`),
            ...[
              ...failed,
              ...result.failed.map(({ name, reason }) => `${name}: ${reason}`),
            ].map((reason) => `Failed ${reason}`),
          ].join('\n'),
          actions: [
            { label: canReload ? 'Later' : 'Done', run: () => browser.close() },
            ...(canReload
              ? [{ label: 'Reload now', run: () => browser.close(true) }]
              : []),
          ],
        });
      })
      .catch((error: unknown) => {
        for (const name of operations.keys()) {
          record(name, 'error');
        }
        if (browser.current(working)) {
          browser.replace({
            title: 'Could not save project skills',
            text: errorLabel(error),
            actions: [back],
          });
        }
      });
  }

  type Stage = Awaited<ReturnType<typeof stageProjectSkills>>;

  async function review(
    stages: Array<Stage>,
    signal: AbortSignal,
    extraFailures: Array<string> = [],
    expected?: Array<ProjectSkill>,
  ): Promise<SkillBrowserPage> {
    const releaseStages = () => stages.forEach((stage) => release(stage, ctx));
    const close = () => {
      if (saving) {
        void saving.then(releaseStages, releaseStages);
      } else {
        releaseStages();
      }
    };
    try {
      const current = await listProjectSkills(ctx.cwd);
      signal.throwIfAborted();
      const names = new Set<string>();
      const changes: Array<SkillChange> = [];
      const skipped: Array<string> = [];
      const failed = [
        ...extraFailures,
        ...stages.flatMap((stage) => stage.failed),
      ];
      const confirmLines: Array<string> = [];
      const previews: Array<string> = [];

      for (const staged of stages.flatMap((stage) => stage.skills)) {
        const path = `${projectSkillDirectory}/${staged.name}`;
        const key = staged.name.toLowerCase();
        if (names.has(key)) {
          skipped.push(
            `${staged.name} because another selection uses ${path}.`,
          );
          continue;
        }
        names.add(key);
        const previous = current.find(
          (item) => item.name.toLowerCase() === key,
        );
        if (
          previous?.state === 'local' ||
          (previous && previous.name !== staged.name)
        ) {
          skipped.push(`${staged.name} because ${path} already exists.`);
          continue;
        }
        if (
          expected &&
          !expected.some(
            (item) =>
              item.name === staged.name &&
              JSON.stringify(item) === JSON.stringify(previous),
          )
        ) {
          skipped.push(
            `${staged.name} because its destination or install record changed.`,
          );
          continue;
        }
        changes.push({
          kind: 'install',
          staged,
          ...(previous ? { previous } : null),
        });
        confirmLines.push(`${previous ? 'Replace' : 'Install'} ${path}`);
        previews.push(skillPreview(staged, previous));
      }
      const feedback = [
        ...skipped.map((message) => `Skipped ${message}`),
        ...failed.map((message) => `Failed ${message}`),
      ];
      return {
        title: changes.length
          ? 'Review skill contents'
          : 'No skills to install',
        summary: changes.length
          ? 'Review the files before you install. Skills can direct Pi to run scripts.'
          : undefined,
        text: [...previews, ...feedback].join('\n\n'),
        actions: [
          back,
          ...(changes.length
            ? [
                {
                  label: 'Continue',
                  run() {
                    browser.push({
                      title: expected ? 'Confirm update' : 'Confirm install',
                      summary: changes.some((change) => change.previous)
                        ? 'Replacing a managed copy removes its local edits.'
                        : undefined,
                      text: [...confirmLines, ...feedback].join('\n'),
                      actions: [
                        back,
                        {
                          requiresReview: true,
                          label: expected ? 'Update skills' : 'Install skills',
                          run: () => commit(changes, skipped, failed),
                        },
                      ],
                    });
                  },
                },
              ]
            : []),
        ],
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  }

  function add(input: string | SkillReference) {
    let reference: SkillReference;
    try {
      assertOnline();
      assertWritable(ctx);
      reference = typeof input === 'string' ? parseSkillSource(input) : input;
    } catch (error) {
      showError('Could not open source', error);
      return;
    }
    const { repo, skill } = reference;
    load(`Skills in ${repo}`, 'Fetching the repository…', async (signal) => {
      const source = await fetchSkillSource(repo, ctx.cwd, signal);
      let keep = false;
      try {
        signal.throwIfAborted();
        const choices = source.skills;
        if (choices.length === 0) {
          throw new Error('This repository contains no installable skills.');
        }
        if (skill || choices.length === 1) {
          const selected = skill ? [matchSkill(choices, skill)] : choices;
          return await review(
            [await stageProjectSkills(repo, source, selected, signal)],
            signal,
          );
        }
        const selected = new Set<string>();
        const pending = new Set<Promise<Stage>>();
        keep = true;
        return {
          title: `Skills in ${repo}`,
          badge: () => `${selected.size} selected`,
          summary: 'Mark skills with Space. Press Tab for selection actions.',
          items: choices.map((item) => ({
            label: item.name,
            detail: item.description,
            checked: () => selected.has(item.name),
            run() {
              if (selected.has(item.name)) {
                selected.delete(item.name);
              } else {
                selected.add(item.name);
              }
            },
          })),
          actions: [
            {
              label: 'Select all',
              run: () => choices.forEach((item) => selected.add(item.name)),
            },
            { label: 'Clear', run: () => selected.clear() },
            {
              label: 'Review',
              run() {
                if (!selected.size) {
                  showError('Select skills', 'Mark at least one skill.');
                  return;
                }
                load(
                  'Review skill contents',
                  'Preparing the selected files…',
                  async (stageSignal) => {
                    const picked = choices.filter((item) =>
                      selected.has(item.name),
                    );
                    const next = stageProjectSkills(
                      repo,
                      source,
                      picked,
                      stageSignal,
                    );
                    pending.add(next);
                    try {
                      const stage = await next;
                      return await review([stage], stageSignal);
                    } finally {
                      pending.delete(next);
                    }
                  },
                );
              },
            },
          ],
          close() {
            void Promise.allSettled(pending).then(() => release(source, ctx));
          },
        };
      } finally {
        if (!keep) {
          release(source, ctx);
        }
      }
    });
  }

  function sourcePrompt(value = '') {
    browser.push({
      title: 'Add a skill source',
      summary:
        'Use owner/repo, owner/repo@skill, or paste a GitHub or skills.sh link.',
      input: { placeholder: 'owner/repo@skill', value, submit: add },
    });
  }

  function search(query: string) {
    if (!query.trim()) {
      return;
    }
    load(
      'Search skills.sh',
      `Searching for "${displayLabel(query)}"…`,
      async (signal) => {
        assertOnline();
        const results = await searchSkillCatalog(query, signal);
        const project = await listProjectSkills(ctx.cwd);
        return {
          title: `Results for ${displayLabel(query)}`,
          badge: () => `${results.length} found`,
          ...(results.length
            ? null
            : { summary: 'No skills found. Go back to edit the query.' }),
          items: results.map((item) => {
            const reference = item.reference;
            const local = project.find(
              (installed) =>
                installed.record?.repo === reference?.repo &&
                installed.record?.skill === reference?.skill &&
                installed.record !== undefined,
            );
            return {
              label: item.name,
              detail: [
                local ? label[local.state] : '',
                reference?.repo ?? 'Unsupported source',
                item.installs === undefined
                  ? ''
                  : `${compact.format(item.installs)} installs`,
              ]
                .filter(Boolean)
                .join(' · '),
              run() {
                if (reference) {
                  add(reference);
                } else {
                  showError(
                    'Unsupported source',
                    'This installer supports skills from GitHub repositories.',
                  );
                }
              },
            };
          }),
        };
      },
    );
  }

  function confirmRemove(item: ProjectSkill) {
    browser.push({
      title: `Remove ${item.name}?`,
      text: `Remove ${projectSkillDirectory}/${item.name}.\n${item.record?.repo}@${item.record?.skill}`,
      actions: [
        back,
        {
          requiresReview: true,
          label: 'Remove',
          run: () => commit([{ kind: 'remove', previous: item }], [], []),
        },
      ],
    });
  }

  function update(items: Array<ProjectSkill>) {
    load(
      'Review updates',
      'Fetching the latest contents from each repository…',
      async (signal) => {
        assertOnline();
        assertWritable(ctx);
        const stages: Array<Stage> = [];
        const failed: Array<string> = [];
        try {
          for (const [repo, group] of Map.groupBy(
            items,
            (item) => item.record?.repo,
          )) {
            signal.throwIfAborted();
            if (!repo) {
              continue;
            }
            try {
              const source = await fetchSkillSource(repo, ctx.cwd, signal);
              try {
                const selection = group.flatMap((item) => {
                  try {
                    if (!item.record) {
                      return [];
                    }
                    const match = matchSkill(source.skills, item.record.skill);
                    if (match.name !== item.record.skill) {
                      throw new Error(
                        `Upstream renamed ${item.record.skill} to ${match.name}. Review it as a new skill instead.`,
                      );
                    }
                    return [match];
                  } catch (error) {
                    failed.push(`${item.name}: ${errorLabel(error)}`);
                    return [];
                  }
                });
                if (selection.length) {
                  stages.push(
                    await stageProjectSkills(repo, source, selection, signal),
                  );
                }
              } finally {
                release(source, ctx);
              }
            } catch (error) {
              signal.throwIfAborted();
              failed.push(
                ...group.map((item) => `${item.name}: ${errorLabel(error)}`),
              );
            }
          }
          signal.throwIfAborted();
        } catch (error) {
          stages.forEach((stage) => release(stage, ctx));
          throw error;
        }
        return review(stages, signal, failed, items);
      },
    );
  }

  function manage(kind: 'list' | 'remove' | 'update', arg: string) {
    load(
      'Project skills',
      'Reading skills in this project…',
      async (signal) => {
        const items = await listProjectSkills(ctx.cwd);
        signal.throwIfAborted();
        const managed = items.filter(
          (item) => item.record && item.state !== 'local',
        );

        if (kind === 'update' && !arg && managed.length) {
          return {
            title: 'Update project skills',
            text: managed
              .map(
                (item) =>
                  `${item.name} · ${item.record?.repo}@${item.record?.skill}`,
              )
              .join('\n'),
            actions: [
              back,
              { label: 'Review updates', run: () => update(managed) },
            ],
          };
        }
        if (
          arg &&
          kind !== 'list' &&
          !managed.some((item) => item.name === arg)
        ) {
          throw new Error(`"${arg}" is not managed by /skill.`);
        }
        const visible = (kind === 'list' ? items : managed).filter(
          (item) => !arg || item.name === arg,
        );
        return {
          title:
            kind === 'remove' ? 'Remove a managed skill' : 'Project skills',
          summary: visible.length
            ? projectSkillDirectory
            : 'No matching project skills.',
          items: visible.map((item) => ({
            label: item.name,
            detail: item.record
              ? `${label[item.state]} · ${item.record.repo}@${item.record.skill}`
              : label[item.state],
            run() {
              if (kind === 'remove') {
                confirmRemove(item);
              } else if (kind === 'update') {
                update([item]);
              } else {
                browser.push({
                  title: item.name,
                  text: [
                    label[item.state],
                    `${projectSkillDirectory}/${item.name}`,
                    ...(item.record
                      ? [
                          `${item.record.repo}@${item.record.skill}`,
                          `Installed ${item.record.installedAt.slice(0, 10)}`,
                        ]
                      : []),
                  ].join('\n'),
                  actions: [
                    back,
                    ...(item.record
                      ? [
                          { label: 'Review update', run: () => update([item]) },
                          { label: 'Remove…', run: () => confirmRemove(item) },
                        ]
                      : []),
                  ],
                });
              }
            },
          })),
          ...(kind === 'list' && managed.length
            ? {
                actions: [
                  { label: 'Review all updates', run: () => update(managed) },
                ],
              }
            : null),
        };
      },
    );
  }

  return { add, manage, search, sourcePrompt };
}

function skillPreview(staged: StagedSkill, previous: ProjectSkill | undefined) {
  return [
    `${previous ? 'Replace' : 'Install'} ${projectSkillDirectory}/${staged.name}`,
    `${staged.repo}@${staged.skill}`,
    staged.description,
    '',
    `Files (${staged.files.length})`,
    ...staged.files.map(({ path }) => path),
    '',
    'SKILL.md',
    staged.markdown,
    // The markdown can tell the agent to run or follow any of these.
    ...staged.files.flatMap((file) =>
      file.path === 'SKILL.md'
        ? []
        : ['', file.path, 'text' in file ? file.text : file.note],
    ),
  ].join('\n');
}

export default function skills(pi: ExtensionAPI): void {
  installWorkspaceTrust(pi);
  pi.registerCommand('skill', {
    description: 'Find, review, and install skills.sh skills for this project',
    getArgumentCompletions(prefix) {
      const matches = skillCommands.filter((command) =>
        command.startsWith(prefix),
      );
      return matches.length
        ? matches.map((command) => ({ value: command, label: command }))
        : null;
    },
    async handler(args, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        ctx.ui.notify('/skill needs the interactive terminal.', 'warning');
        return;
      }
      const { kind, arg } = parseSkillCommand(args);
      const reload = await openSkillBrowser(ctx, (browser) => {
        const actions = workflow(ctx, browser);
        queueMicrotask(() => {
          if (kind === 'find') {
            actions.search(arg);
          } else if (kind === 'add') {
            if (arg) {
              actions.add(arg);
            } else {
              actions.sourcePrompt();
            }
          } else {
            actions.manage(kind, arg);
          }
        });
        return {
          title: 'Search skills.sh',
          input: {
            placeholder: 'Search by task or skill name',
            value: kind === 'find' ? arg : '',
            submit: actions.search,
          },
          shortcuts: [
            {
              key: 'ctrl+o',
              hint: '^O',
              label: 'Add source',
              run: () => actions.sourcePrompt(),
            },
            {
              key: 'ctrl+g',
              hint: '^G',
              label: 'Manage installed',
              run: () => actions.manage('list', ''),
            },
          ],
        };
      });
      if (reload) {
        if (ctx.isIdle()) {
          await ctx.reload();
        } else {
          ctx.ui.notify('Run /reload when Pi is idle.', 'info');
        }
      }
    },
  });
}
