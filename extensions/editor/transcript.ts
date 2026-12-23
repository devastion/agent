import { isRecord } from '@devastion/lib';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

import { redact } from '@devastion/lib';
import { redactData } from './redact-data.ts';
import { plainText } from './plain-text.ts';
import { sanitizeTerminalText } from '@devastion/lib/ui';
import { Text } from './text.ts';
import type { Span } from './text.ts';

type Entry = ReturnType<
  ExtensionContext['sessionManager']['getBranch']
>[number];
export type Message = Extract<Entry, { type: 'message' }>['message'];
export type Block = {
  id: string;
  entryId?: string;
  label: string;
  text: string;
  foldable: boolean;
  thinking?: boolean;
  role?: 'user' | 'assistant';
  tool?: { name: string; input?: string; command?: string; error: boolean };
  group?: ReadonlyArray<Block>;
  parent?: string;
};
export function blockText(block: Block, folded: boolean) {
  if (folded) {
    return block.label;
  }
  return block.text ? `${block.label}\n${block.text}` : block.label;
}

export type Anchor = { id: string; offset: number };
export type PartialTool = { id: string; name: string; result: unknown };

function content(value: unknown): string {
  if (typeof value === 'string') {
    return sanitizeTerminalText(value);
  }
  if (!Array.isArray(value)) {
    return '';
  }
  return value
    .flatMap((part: unknown) => {
      if (!part || typeof part !== 'object' || !('type' in part)) {
        return [];
      }
      if (
        part.type === 'text' &&
        'text' in part &&
        typeof part.text === 'string'
      ) {
        return [sanitizeTerminalText(part.text)];
      }
      return part.type === 'image' ? ['[image attachment]'] : [];
    })
    .join('\n');
}

export function messageId(role: string, timestamp: number) {
  return `${role}:${timestamp}`;
}

export function messageKey(message: Message) {
  if (message.role === 'toolResult') {
    return `tool:${message['toolCallId']}`;
  }
  return messageId(message.role, message['timestamp']);
}

function messageBlocks(id: string, message: Message): Array<Block> {
  if (message.role === 'user') {
    return [
      {
        id,
        role: 'user',
        label: 'User',
        text: content(message.content),
        foldable: false,
      },
    ];
  }
  if (message.role === 'assistant') {
    const blocks: Array<Block> = [];
    for (const [index, part] of message.content.entries()) {
      if (part.type === 'thinking' && part.thinking && !part.redacted) {
        blocks.push({
          id: `${id}:thinking:${index}`,
          label: 'Thinking',
          text: plainText(part.thinking),
          foldable: true,
          thinking: true,
        });
      }
    }
    const body = content(message.content);
    if (body) {
      blocks.push({
        id,
        role: 'assistant',
        label: 'Assistant',
        text: body,
        foldable: false,
      });
    }
    return blocks;
  }
  if (message.role === 'toolResult') {
    return [
      {
        id,
        label: `Tool: ${plainText(message.toolName)}${message.isError ? ' [error]' : ''}`,
        tool: { name: plainText(message.toolName), error: message.isError },
        text: content(message.content),
        foldable: true,
      },
    ];
  }
  if (message.role === 'bashExecution') {
    return [
      {
        id,
        label: `Shell output · ${message.cancelled ? 'cancelled' : `exit ${message.exitCode ?? '?'}`}`,
        tool: {
          name: 'shell',
          command: sanitizeTerminalText(message['command']),
          error: message.cancelled || message.exitCode !== 0,
        },
        text: sanitizeTerminalText(message.output),
        foldable: true,
      },
    ];
  }
  return [];
}

function entryBlocks(entry: Entry, id: string): Array<Block> {
  if (entry.type === 'message') {
    return messageBlocks(id, entry.message);
  }
  if (entry.type === 'custom_message' && entry.display) {
    return [
      {
        id,
        label: plainText(entry.customType),
        text: content(entry.content),
        foldable: true,
      },
    ];
  }
  if (entry.type === 'branch_summary' || entry.type === 'compaction') {
    return [
      { id, label: 'Summary', text: plainText(entry.summary), foldable: true },
    ];
  }
  return [];
}

function partialToolBlock(tool: PartialTool, id: string): Block {
  const { result } = tool;
  const parts =
    result && typeof result === 'object' && 'content' in result
      ? result.content
      : undefined;
  const body = content(parts);
  return {
    id,
    label: `Tool: ${plainText(tool.name)} [running]`,
    tool: { name: plainText(tool.name), error: false },
    text: body,
    foldable: true,
  };
}

export function groupTools(blocks: ReadonlyArray<Block>) {
  const result: Array<Block> = [];
  let tools: Array<Block> = [];
  function flush() {
    const first = tools[0];
    if (first && tools.length > 1) {
      const id = `group:${first.id}`;
      const errors = tools.filter((block) => block.tool?.error).length;
      const names = new Set(tools.map((block) => block.tool?.name));
      result.push({
        id,
        label: `${tools.length} tools${errors ? ` · ${errors} failed` : ''} · ${[...names].join(', ')}`,
        text: '',
        foldable: true,
        group: tools,
      });
      for (const tool of tools) {
        result.push({ ...tool, parent: id });
      }
    } else if (first) {
      result.push(first);
    }
    tools = [];
  }
  for (const block of blocks) {
    if (block.tool) {
      tools.push(block);
    } else {
      flush();
      result.push(block);
    }
  }
  flush();
  return result;
}

export function createTranscript(mask = redact, revision = () => 0) {
  const safeText = (text: string) => mask(sanitizeTerminalText(mask(text)));
  type Cached = { input: unknown; blocks: ReadonlyArray<Block> };
  let cache = new WeakMap<Entry, Cached>();
  let version = revision();

  function format(block: Block, args: unknown): Block {
    const text = safeText(block.text);
    const label = safeText(block.label);
    if (!block.tool) {
      return text === block.text && label === block.label
        ? block
        : { ...block, label, text };
    }
    const tool = { ...block.tool, name: safeText(block.tool.name) };
    if (tool.command) {
      tool.command = safeText(tool.command);
    }
    if (args !== undefined) {
      try {
        const masked = redactData(args, safeText);
        const input = JSON.stringify(masked, null, 2);
        if (input !== undefined) {
          tool.input = input;
        }
        if (
          isRecord(masked) &&
          typeof masked['command'] === 'string' &&
          block.tool.name === 'bash'
        ) {
          tool.command = masked['command'];
        }
      } catch {
        delete tool.input;
      }
    }
    return { ...block, label, tool, text };
  }

  return (
    entries: ReadonlyArray<Entry>,
    live: Iterable<Message>,
    tools: Iterable<PartialTool>,
  ) => {
    const currentVersion = revision();
    if (version !== currentVersion) {
      cache = new WeakMap();
      version = currentVersion;
    }
    const blocks: Array<Block> = [];
    const saved = new Set<string>();
    const inputs = new Map<string, { args: unknown; streaming: boolean }>();
    function collect(message: Message, streaming: boolean) {
      if (message.role === 'assistant') {
        for (const part of message.content) {
          if (part.type === 'toolCall') {
            inputs.set(`tool:${part.id}`, { args: part.arguments, streaming });
          }
        }
      }
    }
    for (const entry of entries) {
      if (entry.type === 'message') {
        collect(entry.message, false);
        saved.add(messageKey(entry.message));
      }
    }
    const additions: Array<Message> = [];
    for (const message of live) {
      const key = messageKey(message);
      if (!saved.has(key)) {
        collect(message, true);
        saved.add(key);
        additions.push(message);
      }
    }

    for (const entry of entries) {
      let id = entry.id;
      if (
        entry.type === 'message' &&
        (entry.message.role === 'toolResult' ||
          entry.message.role === 'assistant')
      ) {
        id = messageKey(entry.message);
      }
      const input = inputs.get(id);
      let formatted = input?.streaming ? undefined : cache.get(entry);
      if (!formatted || formatted.input !== input?.args) {
        formatted = {
          input: input?.args,
          blocks: entryBlocks(entry, id).map((block) =>
            format(
              block.id === id ? { ...block, entryId: entry.id } : block,
              input?.args,
            ),
          ),
        };
        if (!input?.streaming) {
          cache.set(entry, formatted);
        }
      }
      blocks.push(...formatted.blocks);
    }
    for (const message of additions) {
      const key = messageKey(message);
      for (const block of messageBlocks(key, message)) {
        blocks.push(format(block, inputs.get(block.id)?.args));
      }
    }
    for (const tool of tools) {
      const id = `tool:${tool.id}`;
      if (!saved.has(id)) {
        blocks.push(format(partialToolBlock(tool, id), inputs.get(id)?.args));
      }
    }
    return blocks;
  };
}

export type Row = Span & { id: string; source: string };

export class TranscriptDocument {
  #blocks = new Map<
    string,
    { source: string; text: Text; width: number; rows: Array<Row> }
  >();

  rows(
    blocks: ReadonlyArray<Block>,
    folded: ReadonlySet<string>,
    width: number,
  ) {
    return blocks.flatMap((block) => {
      const source = blockText(block, folded.has(block.id));
      let layout = this.#blocks.get(block.id);
      if (layout?.source !== source || layout.width !== width) {
        const text = layout?.source === source ? layout.text : new Text(source);
        layout = {
          source,
          text,
          width,
          rows: text
            .rows(width)
            .map((row) => Object.assign(row, { source, id: block.id })),
        };
        this.#blocks.set(block.id, layout);
      }
      return layout.rows;
    });
  }

  text(id: string) {
    return this.#blocks.get(id)?.text;
  }

  index(rows: ReadonlyArray<Row>, anchor: Anchor) {
    return rows.findLastIndex(
      (row) => row.id === anchor.id && row.start <= anchor.offset,
    );
  }
}
