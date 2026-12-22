import { relative } from 'node:path';

import { resolveToolPath } from '@devastion/lib';
import { redactionMarker } from '@devastion/lib';
import type { EditorTarget } from './neovim.ts';
import { cleanText } from '@devastion/lib/ui';
import type { MenuAction, MenuItem } from '@devastion/lib/ui';
import { cellsFor, exportTable } from './cells.ts';
import type { Cell } from './cells.ts';
import { blockText } from './transcript.ts';
import type { Block } from './transcript.ts';

type Actions = {
  cwd: string;
  copy: (text: string) => void;
  insert: (text: string, mode?: 'prepare' | 'restore') => void;
  edit: (target: EditorTarget) => void;
};

function cellTitle(cell: Cell) {
  switch (cell.kind) {
    case 'code':
      return cell.language || 'code';
    case 'table':
      return `table ${cell.rows.length}×${cell.rows[0]?.length ?? 0}`;
    case 'tool':
    case 'group':
      return cell.block.label;
    default:
      return cell.kind;
  }
}

export const isShell = (language: string) =>
  ['sh', 'bash', 'zsh', 'shell'].includes(language);

export function actionsFor(
  cell: Cell,
  { cwd, copy: write, insert, edit }: Actions,
) {
  const copy = (text: string) => write(cleanText(text));
  const { block, text } = cell;
  const actions: Array<MenuAction> = [];
  const add = (key: string, label: string, run: () => void) =>
    actions.push({ key, label, run });
  if (cell.kind === 'group') {
    const group = block.group ?? [];
    add('y', 'Copy all outputs', () =>
      copy(group.map((tool) => blockText(tool, false)).join('\n\n')),
    );
    add('i', 'Copy all inputs', () =>
      copy(
        `[${group.map((tool) => tool.tool?.input ?? JSON.stringify(tool.tool?.command ?? null)).join(',\n')}]`,
      ),
    );
    return actions;
  }
  const command =
    cell.kind === 'tool'
      ? block.tool?.command
      : cell.kind === 'code' && isShell(cell.language)
        ? text
        : undefined;
  const primary = command || text;
  if (primary) {
    add(
      'y',
      command
        ? 'Copy command'
        : cell.kind === 'table'
          ? 'Copy Markdown'
          : `Copy ${cell.kind === 'tool' ? 'output' : cell.kind}`,
      () => copy(primary),
    );
    add(
      'p',
      command ? 'Insert command into prompt' : 'Insert into prompt',
      () => insert(primary),
    );
  }
  if (cell.kind === 'code') {
    add('m', 'Copy with fences', () =>
      copy(blockText(block, false).slice(cell.start, cell.end)),
    );
    add('e', 'View snippet in Neovim', () =>
      edit({ code: text, language: cell.language }),
    );
  } else if (cell.kind === 'file') {
    const absolute = resolveToolPath(cell.file.path, cwd);
    add('e', 'Open in Neovim at line', () => edit(cell.file));
    add('a', 'Copy absolute path', () => copy(absolute));
    add('r', 'Copy relative path', () => copy(relative(cwd, absolute)));
  } else if (cell.kind === 'table') {
    add('m', 'Copy Markdown source', () => copy(text));
    add('t', 'Copy TSV', () => write(exportTable(cell.rows, '\t')));
    add('c', 'Copy CSV', () => write(exportTable(cell.rows, ',')));
  } else if (cell.kind === 'tool') {
    const input = block.tool?.input;
    if (input) {
      add('i', 'Copy input JSON', () => copy(input));
    }
    if (text) {
      add('o', 'Copy output', () => copy(text));
      if (block.tool?.error) {
        add('?', 'Ask about error', () =>
          insert(`Why did this fail?\n\n${text}`),
        );
      }
    }
  }
  if (command && !redactionMarker.test(command)) {
    add('r', 'Prepare ! command', () => insert(`! ${command}`, 'prepare'));
    add('R', 'Prepare !! command (omit output from context)', () =>
      insert(`!! ${command}`, 'prepare'),
    );
  }
  if (cell.kind === 'code' || cell.kind === 'tool') {
    const path = /^\+\+\+ (?!\/dev\/null)(?:b\/)?([^\t\n]+)/mu.exec(text)?.[1];
    if (path?.trim() && !redactionMarker.test(path)) {
      add('d', 'Copy patch', () => copy(text));
      add('f', 'Open affected file', () => edit({ path, line: 1 }));
    }
  }
  if (block.role === 'user') {
    add('u', 'Restore user prompt', () => insert(block.text, 'restore'));
  }
  if (block.role === 'assistant') {
    if (cell.kind !== 'assistant') {
      add('A', 'Copy entire response', () => copy(block.text));
    }
    add('q', 'Quote in prompt', () =>
      insert(`${text.replaceAll(/^/gmu, '> ')}\n`),
    );
  }
  return actions;
}

export function cellId(cell: Cell) {
  return `${cell.block.id}:${cell.kind}:${cell.start}`;
}

/** Lists transcript cells for the action menu, latest first. */
export function cellMenu(blocks: () => ReadonlyArray<Block>, actions: Actions) {
  let source: ReadonlyArray<Block> | undefined;
  let cells: ReadonlyMap<string, Cell> = new Map();
  let items: ReadonlyArray<MenuItem> = [];
  return {
    items() {
      const current = blocks();
      if (current !== source) {
        source = current;
        cells = new Map(
          current
            .flatMap(cellsFor)
            .reverse()
            .map((cell) => [cellId(cell), cell]),
        );
        items = Array.from(cells, ([id, cell]) => {
          const command =
            cell.kind === 'tool' ? cell.block.tool?.command : undefined;
          return {
            id,
            title: cellTitle(cell),
            preview: (command ?? cell.text)
              .slice(0, 180)
              .replaceAll(/\s+/gu, ' ')
              .trim(),
            search: [cell.text, cell.block.tool?.command ?? ''],
            copyAll: cell.kind === 'tool' ? 'o' : 'y',
            actions: () => actionsFor(cell, actions),
          };
        });
      }
      return items;
    },
    cell: (id: string) => cells.get(id),
  };
}
