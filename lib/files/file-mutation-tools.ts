const fileMutations = new Set(['edit', 'write']);

export function isFileMutationTool(toolName: string): boolean {
  return fileMutations.has(toolName);
}
