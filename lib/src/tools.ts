const fileMutations = new Set(['edit', 'write']);

export function isFileMutation(toolName: string): boolean {
  return fileMutations.has(toolName);
}
