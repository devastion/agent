import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';
import { extensionConfig } from '../extensions/config.ts';

const root = join(import.meta.dirname, '..');
const update = 'Run vp test run tests/options.test.ts -u to update it.';

interface Option {
  name: string;
  value: string;
  description: string;
}

function listOptions(schema: unknown, prefix = ''): Array<Option> {
  if (!isRecord(schema) || !isRecord(schema['properties'])) {
    throw new Error(`No options under "${prefix}"`);
  }
  return Object.entries(schema['properties']).flatMap(([key, option]) => {
    const name = prefix + key;
    if (isRecord(option) && 'properties' in option) {
      return listOptions(option, `${name}.`);
    }
    if (
      !isRecord(option) ||
      !('default' in option) ||
      typeof option['description'] !== 'string'
    ) {
      throw new Error(`${name} needs a default and a description`);
    }
    const { default: initial, description } = option;
    const value =
      typeof initial === 'string' ? initial : JSON.stringify(initial);
    return [{ name: `\`${name}\``, value: `\`${value}\``, description }];
  });
}

function table(rows: ReadonlyArray<Option>) {
  const header = {
    name: 'Option under `extensions`',
    value: 'Default',
    description: 'Behavior',
  };
  const all = [header, ...rows];
  const width = (key: keyof Option) =>
    Math.max(...all.map((row) => row[key].length));
  const widths = {
    name: width('name'),
    value: width('value'),
    description: width('description'),
  };
  const line = (row: Option, fill = ' ') =>
    `| ${row.name.padEnd(widths.name, fill)} | ${row.value.padEnd(widths.value, fill)} | ${row.description.padEnd(widths.description, fill)} |`;
  return [
    line(header),
    line({ name: '', value: '', description: '' }, '-'),
    ...rows.map((row) => line(row)),
  ].join('\n');
}

test('Nix reads the current option schema', async () => {
  await expect(
    `${JSON.stringify(extensionConfig, undefined, 2)}\n`,
    update,
  ).toMatchFileSnapshot(join(root, 'nix/extension-options.json'));
});

test('the README lists the current options', async () => {
  const path = join(root, 'README.md');
  const [before, rest] = readFileSync(path, 'utf8').split(
    '<!-- options:start -->',
  );
  const after = rest?.split('<!-- options:end -->')[1];
  expect(after).toBeDefined();
  const options = table(listOptions(extensionConfig));
  await expect(
    `${before}<!-- options:start -->\n\n${options}\n\n<!-- options:end -->${after}`,
    update,
  ).toMatchFileSnapshot(path);
});
