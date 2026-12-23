export const stages = [
  'build',
  'check',
  'lint',
  'typecheck',
  'test',
  'knip',
] as const;

export type Stage = (typeof stages)[number];
export type ValidationCheck = { stage: Stage; command: string };
