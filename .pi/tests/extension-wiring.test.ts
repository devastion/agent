import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { discoverAndLoadExtensions } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vite-plus/test';

const root = join(import.meta.dirname, '..', '..');

const expected: Record<string, Array<string>> = {
  'generated-guard.ts': ['tool_call'],
  'no-comments.ts': ['tool_result'],
  'nix-hash-reminder.ts': ['agent_settled', 'session_start'],
  'speckit-hooks.ts': ['agent_settled', 'input'],
  'speckit-status.ts': ['agent_settled', 'before_agent_start', 'session_start'],
};

describe('project pi extensions', () => {
  it('load through pi discovery and register their events', async () => {
    const agentDir = mkdtempSync(join(tmpdir(), 'agent-dir-'));
    const result = await discoverAndLoadExtensions([], root, agentDir);

    expect(result.errors).toEqual([]);
    const registered = Object.fromEntries(
      result.extensions
        .filter((extension) => extension.path.startsWith(root))
        .map((extension) => [
          basename(extension.path),
          [...extension.handlers.keys()].sort(),
        ]),
    );
    expect(registered).toEqual(
      Object.fromEntries(
        Object.entries(expected).map(([name, events]) => [
          name,
          [...events].sort(),
        ]),
      ),
    );
  });
});
