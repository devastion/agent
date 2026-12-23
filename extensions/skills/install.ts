import { recordAction } from '@devastion/telemetry';
import type { BrowserPage } from '@devastion/lib/ui';
import { assertWritable, errorLabel, release } from './pages.ts';
import type { SkillPages } from './pages.ts';
import {
  changeProjectSkills,
  listProjectSkills,
  projectSkillDirectory,
  sameProjectSkill,
  skillChangeName,
} from './project-installations.ts';
import type { ProjectSkill, SkillChange } from './project-installations.ts';
import type { StagedSkill, stageProjectSkills } from './staging.ts';

const operationLabels = {
  install: { done: 'Installed', action: 'skill_install' },
  update: { done: 'Updated', action: 'skill_update' },
  remove: { done: 'Removed', action: 'skill_remove' },
} as const;

export type Stage = Awaited<ReturnType<typeof stageProjectSkills>>;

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

    ...staged.files.flatMap((file) =>
      file.path === 'SKILL.md'
        ? []
        : ['', file.path, 'text' in file ? file.text : file.note],
    ),
  ].join('\n');
}

export type Installer = ReturnType<typeof createInstaller>;

export function createInstaller(
  { ctx, browser, back }: SkillPages,
  pending: Set<Promise<void>>,
  shutdown: AbortSignal,
) {
  let saving: Promise<unknown> | undefined;

  function commit(
    changes: Array<SkillChange>,
    skipped: Array<string>,
    failed: Array<string>,
  ) {
    if (shutdown.aborted) {
      return;
    }
    const working: BrowserPage = {
      title: 'Saving project skills',
      summary: 'Applying the reviewed changes…',
      locked: true,
    };
    browser.push(working);

    const operations = new Map(
      changes.map((change) => [
        skillChangeName(change),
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
    const operation = apply()
      .then(
        (result) => {
          for (const name of result.changed) {
            record(name, 'success');
          }
          for (const { name } of result.failed) {
            record(name, 'error');
          }
          if (shutdown.aborted || !browser.current(working)) {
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
                ...result.failed.map(
                  ({ name, reason }) => `${name}: ${reason}`,
                ),
              ].map((reason) => `Failed ${reason}`),
            ].join('\n'),
            actions: [
              {
                label: canReload ? 'Later' : 'Done',
                run: () => browser.close(),
              },
              ...(canReload
                ? [{ label: 'Reload now', run: () => browser.close(true) }]
                : []),
            ],
          });
        },
        (error: unknown) => {
          for (const name of operations.keys()) {
            record(name, 'error');
          }
          if (!shutdown.aborted && browser.current(working)) {
            browser.replace({
              title: 'Could not save project skills',
              text: errorLabel(error),
              actions: [back],
            });
          }
        },
      )
      .catch(() => {
        // The results were recorded before rendering. The page may have closed.
      });
    saving = operation;
    pending.add(operation);
    void operation.then(() => pending.delete(operation));
  }

  async function review(
    stages: Array<Stage>,
    signal: AbortSignal,
    extraFailures: Array<string> = [],
    expected?: Array<ProjectSkill>,
  ): Promise<BrowserPage> {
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
              item.name === staged.name && sameProjectSkill(item, previous),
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

  return { commit, review };
}
