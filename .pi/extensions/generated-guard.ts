import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { pathInput, projectPath } from '@devastion/lib';

const SPEC_KIT_FIX =
  'Spec Kit owns this file. Change it with the specify CLI or the matching /speckit command instead of editing it by hand.';

const SPEC_KIT_WRITABLE = [
  /^\.specify\/memory\//,
  /^\.specify\/assessments\//,
  /^\.specify\/feature\.json$/,
  /^\.specify\/extensions\.yml$/,
  /^\.specify\/extensions\/[^/]+\/[^/]+-config\.yml$/,
  /^\.specify\/templates\/[^/]+\.md$/,
  /^\.specify\/workflows\/speckit\/workflow\.yml$/,
];

const RULES: Array<{ pattern: RegExp; fix: string }> = [
  {
    pattern: /^dist\//,
    fix: 'dist/ is build output. Change the source and run `vp run build`.',
  },
  {
    pattern: /^node_modules\//,
    fix: 'node_modules/ is installed by the package manager. Run `vp install`.',
  },
  {
    pattern: /^pnpm-lock\.yaml$/,
    fix: 'pnpm-lock.yaml is generated. Change package.json or pnpm-workspace.yaml and run `vp install`.',
  },
  {
    pattern: /^flake\.lock$/,
    fix: 'flake.lock is generated. Run `nix flake lock` or `nix flake update`.',
  },
  { pattern: /^\.specify\//, fix: SPEC_KIT_FIX },
  { pattern: /^\.pi\/prompts\/speckit\.[^/]+\.md$/, fix: SPEC_KIT_FIX },
];

export function blockReason(
  cwd: string,
  toolName: string,
  input: unknown,
): string | undefined {
  const path = pathInput(input);
  if (toolName !== 'edit' && toolName !== 'write') {
    return undefined;
  }
  return path === undefined ? undefined : generatedReason(cwd, path);
}

function generatedReason(cwd: string, path: string): string | undefined {
  const rel = projectPath(cwd, path);
  if (
    rel === undefined ||
    SPEC_KIT_WRITABLE.some((pattern) => pattern.test(rel))
  ) {
    return undefined;
  }
  const rule = RULES.find((entry) => entry.pattern.test(rel));
  return rule === undefined
    ? undefined
    : `generated-guard: ${rel} must not be edited by hand. ${rule.fix}`;
}

export default function generatedGuard(pi: ExtensionAPI): void {
  pi.on('tool_call', (event, ctx) => {
    const reason = blockReason(ctx.cwd, event.toolName, event.input);
    return reason === undefined ? undefined : { block: true, reason };
  });
}
