import { expect, test } from 'vite-plus/test';
import { isDestructive } from '../src/destructive.ts';

test.each([
  'rm -rf folder',
  '/bin/rm -f -R -- folder',
  'command rm --recursive folder',
  'git -C repo clean -ffd',
  'git reset --hard HEAD',
  '(rm -rf folder)',
  'echo $(rm -rf folder)',
  'echo `rm -rf folder`',
  String.raw`\rm -rf folder`,
  '"rm" -rf folder',
  'bash -c "rm -rf folder"',
  'rm \\\n  -rf folder',
  'find . -name "*.log" | xargs rm -r',
  'find . -name "*.log" -delete',
  'find . -type d -exec rm -rf {} +',
  'git checkout -- .',
  'git checkout main -- file',
  'git checkout .',
  'git switch --discard-changes main',
  'git restore .',
  'git restore --staged --worktree file',
  'git push --force',
  'git push -f origin main',
  'git push --force-with-lease=main',
  'git push origin +main',
  'git push origin :topic',
  'git branch -D topic',
  'git branch --delete --force topic',
  'git -c user.name=x stash drop',
  'git stash clear',
])('recognizes destructive commands in %s', (command) => {
  expect(isDestructive(command)).toBe(true);
});

test.each([
  'rm file',
  'git clean -n',
  'git reset --soft HEAD',
  'grep -r pattern .',
  'find . -name "*.log"',
  'git checkout -b topic',
  'git switch topic',
  'git restore --staged file',
  'git push -u origin topic',
  'git branch -d topic',
  'git stash',
  'git commit -m "Explain rm -rf and git restore"',
  'npm run build > output.log',
])('leaves ordinary commands alone in %s', (command) =>
  expect(isDestructive(command)).toBe(false),
);
