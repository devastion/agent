import { displayLabel } from '@devastion/lib/ui';
import type { Installer, Stage } from './install.ts';
import { assertOnline, assertWritable, release, stateLabels } from './pages.ts';
import type { SkillPages } from './pages.ts';
import { listProjectSkills, stageProjectSkills } from './project.ts';
import {
  fetchSkillSource,
  matchSkill,
  parseSkillSource,
  searchSkillCatalog,
} from './source.ts';
import type { SkillReference } from './source.ts';

const compact = new Intl.NumberFormat('en', { notation: 'compact' });

/** Searches skills.sh and picks skills from a repository. */
export function createBrowse(
  { ctx, browser, showError, load }: SkillPages,
  { review }: Installer,
) {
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
                local ? stateLabels[local.state] : '',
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

  return { add, search, sourcePrompt };
}
