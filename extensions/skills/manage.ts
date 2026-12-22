import type { Installer, Stage } from './install.ts';
import {
  assertOnline,
  assertWritable,
  errorLabel,
  release,
  stateLabels,
} from './pages.ts';
import type { SkillPages } from './pages.ts';
import {
  listProjectSkills,
  projectSkillDirectory,
  stageProjectSkills,
} from './project.ts';
import type { ProjectSkill } from './project.ts';
import { fetchSkillSource, matchSkill } from './source.ts';

/** Lists, updates and removes the skills in this project. */
export function createManager(
  { ctx, browser, back, load }: SkillPages,
  { commit, review }: Installer,
) {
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
              ? `${stateLabels[item.state]} · ${item.record.repo}@${item.record.skill}`
              : stateLabels[item.state],
            run() {
              if (kind === 'remove') {
                confirmRemove(item);
              } else if (kind === 'update') {
                update([item]);
              } else {
                browser.push({
                  title: item.name,
                  text: [
                    stateLabels[item.state],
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

  return manage;
}
