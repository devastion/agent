import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vite-plus/test';
import { gitWarning } from '../../extensions/sandbox/git.ts';

function repository() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agent-git-test-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, 'main');
  mkdirSync(join(main, '.git/worktrees/linked'), { recursive: true });
  mkdirSync(join(main, 'packages/app'), { recursive: true });
  const linked = join(root, 'linked');
  mkdirSync(linked);
  writeFileSync(
    join(linked, '.git'),
    `gitdir: ${join(main, '.git/worktrees/linked')}\n`,
  );
  return { root, main, linked };
}

test('warns only when Git data is out of reach', () => {
  const { root, main, linked } = repository();
  expect(gitWarning(main, [])).toBeUndefined();
  expect(gitWarning(join(main, 'packages/app'), [])).toContain(
    `inside the repository at ${main}`,
  );
  expect(gitWarning(linked, [])).toContain('extraReadPaths');
  expect(gitWarning(linked, [join(main, '.git')])).toBeUndefined();
  expect(gitWarning(root, [])).toBeUndefined();
});
