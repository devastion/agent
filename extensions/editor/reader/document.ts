import { Text } from '../vim/text-buffer.ts';
import type { Span } from '../vim/text-buffer.ts';
import { blockText } from '../transcript/blocks.ts';
import type { Anchor, Block } from '../transcript/blocks.ts';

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
