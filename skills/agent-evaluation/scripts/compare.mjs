import { readFileSync } from 'node:fs';

function results(path) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).length === 0 ||
    Object.values(data).some((value) => typeof value !== 'boolean')
  ) {
    throw new Error(
      `Expected a nonempty object mapping case IDs to booleans in ${path}`,
    );
  }
  return data;
}

const paths = process.argv.slice(2);
if (paths.length !== 2) {
  throw new Error('Usage: node compare.mjs baseline.json candidate.json');
}
const before = results(paths[0]);
const after = results(paths[1]);
const ids = Object.keys(before);
if (
  ids.length !== Object.keys(after).length ||
  ids.some((id) => !Object.hasOwn(after, id))
) {
  throw new Error('Case IDs differ between baseline and candidate');
}
process.stdout.write(
  JSON.stringify(
    {
      cases: ids.length,
      baselinePasses: ids.filter((id) => before[id]).length,
      candidatePasses: ids.filter((id) => after[id]).length,
      regressions: ids.filter((id) => before[id] && !after[id]),
      improvements: ids.filter((id) => !before[id] && after[id]),
    },
    null,
    2,
  ) + '\n',
);
