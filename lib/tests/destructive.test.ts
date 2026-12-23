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
  'find . -name "*.log" -exec rm {} +',
  'find . -name "*.log" | xargs rm',
  'timeout 5 sudo rm -rf folder',
  'NAME=value rm -r folder',
  'if test -d folder; then rm -rf folder; fi',
  'clean() { rm -rf folder; }; clean',
  'git commit -m "$(rm -rf folder)"',
  'cat <(rm -rf folder)',
  'bash -c "cd folder && git reset --hard"',
  `sh -c "bash -c 'rm -rf folder'"`,
  'ssh host "rm -rf folder"',
  'eval "rm -rf folder"',
  'bash <<< "rm -rf folder"',
  'bash <<EOF\nrm -rf folder\nEOF',
  'cat <<EOF | sh\nrm -rf folder\nEOF',
  'echo "rm -rf folder" | bash',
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
  'git commit -m "Explain; rm -rf folder is safe"',
  'git commit -m "$(cat <<EOF\nStop asking for rm -rf (folder)\nEOF\n)"',
  'cat > notes.md <<EOF\nRun rm -rf folder to clean up\nEOF',
  'echo "run; git reset --hard to undo"',
  'echo rm -rf folder',
  'rg "rm -rf|git clean -f" src',
  `node -e 'console.log("a; rm -rf b")'`,
  'bash -c "git status"',
  'echo done | bash script.sh',
])('leaves ordinary commands alone in %s', (command) =>
  expect(isDestructive(command)).toBe(false),
);

test.each(['if true', 'echo "unterminated', 'echo $(ls'])(
  'treats the incomplete command %s as destructive',
  (command) => expect(isDestructive(command)).toBe(true),
);

test('does not reject valid Bash', () => {
  for (const command of [
    'for f in *.ts; do echo "${f%.ts}"; done',
    '[[ $a =~ ^x+$ ]] && echo yes || echo no',
    'x=$((1 + 2)); echo "$x" 2>&1 | tee >(cat)',
    "awk '{ print $1 }' file | sort | uniq -c",
    'case $a in b) ;; *) echo c ;; esac',
    "sed -n '1,20p' file && cat <<'EOF'\n$(unterminated\nEOF",
    'arr=(a b); echo "${arr[@]:1}" # a comment with \'quote',
    'nix build .#checks.x86_64-linux.tests -L',
    'git log --format=%h HEAD~3..HEAD -- "*.ts"',
    "jq '.a | select(.b > 1)' <<<'{}'",
  ]) {
    expect(isDestructive(command), command).toBe(false);
  }
});
