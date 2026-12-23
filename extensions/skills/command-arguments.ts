export const skillCommands = [
  'find',
  'add',
  'list',
  'remove',
  'update',
] as const;
export type SkillCommand = (typeof skillCommands)[number];

export function parseSkillCommand(input: string): {
  kind: SkillCommand;
  arg: string;
} {
  const text = input.trim();
  const head = text.split(/\s/u, 1)[0];
  const kind =
    head === 'ls'
      ? 'list'
      : head === 'rm'
        ? 'remove'
        : skillCommands.find((item) => item === head);
  return kind && head
    ? { kind, arg: text.slice(head.length).trim() }
    : { kind: 'find', arg: text };
}
