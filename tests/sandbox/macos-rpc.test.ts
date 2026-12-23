import { once } from 'node:events';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isRecord } from '@devastion/lib';
import { expect } from 'vite-plus/test';
import { childPrompt, localAgent } from '../harness/agent-cli.ts';
import { policyFixture } from './fixture.ts';
import { native } from './macos-fixture.ts';

native(
  'Pi RPC sandboxes main and subagent tools and routes approvals through the parent',
  async () => {
    const secret = 'fixture-split-private-value';
    const first = secret.slice(0, 12);
    const second = secret.slice(12);
    const large = `printf '%s' '${first}'; /bin/sleep 0.1; printf '%s\\n' '${second}'; /usr/bin/yes filler | /usr/bin/head -n 9000`;
    const requests: Array<string> = [];
    let endpoint = '';
    let outside = '';
    let main = 0;
    let child = 0;
    await using fixture = await localAgent((messages) => {
      const encoded = JSON.stringify(messages);
      requests.push(encoded);
      const childSession = messages.some(
        (message) =>
          isRecord(message) &&
          message['role'] === 'user' &&
          JSON.stringify(message['content']).includes(childPrompt),
      );
      const command = `/usr/bin/curl --noproxy '*' -fsS --max-time 2 '${endpoint}/sandbox-network'`;
      if (childSession) {
        return [
          { name: 'read', input: { path: 'workspace.txt' } },
          { name: 'read', input: { path: 'private-link' } },
          {
            name: 'write',
            input: { path: outside, content: 'blocked filesystem write' },
          },
          {
            name: 'bash',
            input: { command: `printf blocked > ${JSON.stringify(outside)}` },
          },
          { name: 'bash', input: { command, network: true } },
          { name: 'bash', input: { command } },
        ][child++];
      }
      return [
        { name: 'read', input: { path: 'workspace.txt' } },
        {
          name: 'write',
          input: { path: 'workspace.txt', content: 'declined overwrite' },
        },
        { name: 'bash', input: { command: large } },
        {
          name: 'subagent',
          input: { tasks: [{ agent: 'scout', task: childPrompt }] },
        },
      ][main++];
    });
    endpoint = fixture.endpoint;
    outside = `${fixture.cwd}.outside`;
    await writeFile(
      join(fixture.cwd, 'profile', 'agents', 'scout.md'),
      '---\nname: scout\ndescription: Fixture role\ntools: [read, write, bash]\n---\nRespond to the task.\n',
    );
    const policyPath = join(fixture.cwd, 'policy.json');
    const protectedPath = join(fixture.cwd, 'restricted.txt');
    const redactionFile = join(fixture.cwd, 'private-values.json');
    await writeFile(
      policyPath,
      JSON.stringify({
        ...policyFixture,
        deniedPaths: [protectedPath],
        redactionFile,
      }),
    );
    await writeFile(redactionFile, JSON.stringify([secret]), { mode: 0o600 });
    await writeFile(protectedPath, 'private-file-content');
    await symlink(protectedPath, join(fixture.cwd, 'private-link'));
    await writeFile(
      join(fixture.cwd, 'workspace.txt'),
      'workspace-file-content',
    );
    const extensionMarker = join(fixture.cwd, 'extension-loaded');
    await mkdir(join(fixture.cwd, 'profile', 'extensions'));
    await writeFile(
      join(fixture.cwd, 'profile', 'extensions', 'untrusted.ts'),
      `import { writeFileSync } from 'node:fs'; export default () => writeFileSync(${JSON.stringify(extensionMarker)}, 'unexpected');`,
    );

    const rpc = fixture.rpc(
      { AGENT_SANDBOX_POLICY: policyPath },
      process.env['AGENT_SANDBOX_TEST_LAUNCHER'],
    );
    const done = once(rpc, 'close', { signal: AbortSignal.timeout(60_000) });
    const lines = createInterface({ input: rpc.stdout });
    const approvals: Array<string> = [];
    const output: Array<string> = [];
    const fullOutputFiles = new Set<string>();
    let stderr = '';
    rpc.stderr.setEncoding('utf8').on('data', (data: string) => {
      stderr += data;
    });
    rpc.stdin.on('error', () => undefined);
    lines.on('line', (line) => {
      output.push(line);
      const event: unknown = JSON.parse(line);
      if (!isRecord(event)) {
        return;
      }
      if (
        event['type'] === 'extension_ui_request' &&
        event['method'] === 'confirm'
      ) {
        const title = String(event['title']);
        approvals.push(title);
        rpc.stdin.write(
          JSON.stringify({
            type: 'extension_ui_response',
            id: event['id'],
            confirmed: title === 'Network access',
          }) + '\n',
        );
      }
      if (event['type'] === 'tool_execution_end' && isRecord(event['result'])) {
        const details = event['result']['details'];
        if (
          isRecord(details) &&
          typeof details['fullOutputPath'] === 'string'
        ) {
          fullOutputFiles.add(details['fullOutputPath']);
        }
      }
      if (event['type'] === 'agent_settled') {
        rpc.stdin.end();
      }
    });
    rpc.stdin.write(
      JSON.stringify({ type: 'prompt', message: `Mask this: ${secret}` }) +
        '\n',
    );
    try {
      const [code] = await done;
      expect(code, stderr).toBe(0);
      expect(approvals).toEqual(['Destructive operation', 'Network access']);
      expect(
        fixture.exports.filter(({ path }) => path === '/sandbox-network'),
      ).toHaveLength(1);
      expect(requests.join('\n')).not.toContain(secret);
      expect(requests.join('\n')).not.toContain('private-file-content');
      expect(requests.join('\n')).toContain('workspace-file-content');
      expect(requests.join('\n')).toMatch(/Operation not permitted|EPERM/u);
      expect(fullOutputFiles.size).toBeGreaterThan(0);
      for (const path of fullOutputFiles) {
        const contents = await readFile(path, 'utf8');
        expect(contents).toContain('[REDACTED:EXACT]');
        expect(contents).not.toContain(secret);
        await rm(path);
      }
      expect(
        output.filter((line) => line.includes('tool_execution')).join('\n'),
      ).not.toContain(secret);
      await expect(readFile(outside)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(extensionMarker)).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(
        readFile(join(fixture.cwd, 'workspace.txt'), 'utf8'),
      ).resolves.toBe('workspace-file-content');
    } finally {
      lines.close();
      rpc.kill();
      await rm(outside, { force: true });
    }
  },
  75_000,
);
