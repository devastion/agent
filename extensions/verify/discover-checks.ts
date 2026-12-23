import { isRecord } from '@devastion/lib/diagnostics';
import type { runCommand } from '@devastion/lib/execution';
import { stages } from './stages.ts';

const files = [
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'vite.config.ts',
  'Cargo.toml',
  'go.mod',
  'pytest.ini',
  'pyproject.toml',
];

export function validationCommands(
  present: Set<string>,
  pkg: unknown,
  config: string,
) {
  const scripts =
    isRecord(pkg) && isRecord(pkg['scripts']) ? pkg['scripts'] : {};
  const vitePlus = /from\s+['"]vite-plus['"]/u.test(config);
  // Inspect the tasks block without evaluating project code.
  const tasks = /^([ \t]*)tasks:\s*\{([\s\S]*?)^\1\}/mu.exec(config)?.[2] ?? '';
  const runner = vitePlus
    ? 'vp'
    : present.has('pnpm-lock.yaml')
      ? 'pnpm'
      : present.has('yarn.lock')
        ? 'yarn'
        : present.has('bun.lock')
          ? 'bun'
          : 'npm';
  const commands = stages
    .values()
    .filter(
      (stage) =>
        Object.hasOwn(scripts, stage) ||
        (vitePlus &&
          new RegExp(`^\\s*['"]?${stage}['"]?\\s*:`, 'mu').test(tasks)),
    )
    .map((stage) => ({ stage, command: `${runner} run ${stage}` }))
    .toArray();
  if (present.has('Cargo.toml')) {
    commands.push(
      { stage: 'check', command: 'cargo check' },
      { stage: 'test', command: 'cargo test' },
    );
  }
  if (present.has('go.mod')) {
    commands.push({ stage: 'test', command: 'go test ./...' });
  }
  if (present.has('pytest.ini') || present.has('pyproject.toml')) {
    commands.push({ stage: 'test', command: 'python3 -m pytest' });
  }
  return commands;
}

export type Run = (command: string) => ReturnType<typeof runCommand>;

export async function projectCommands(run: Run) {
  const names = await run(
    `for f in ${files.join(' ')}; do if test -f "$f"; then echo "$f"; fi; done`,
  );
  const present = new Set(names.output.split('\n'));
  const read = async (name: string) =>
    present.has(name) ? (await run('cat ' + name)).output : '';
  const manifest = await read('package.json');
  return validationCommands(
    present,
    manifest ? JSON.parse(manifest) : {},
    await read('vite.config.ts'),
  );
}
