import type { ReadToolOptions } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export const readOptionsSchema = Type.Object({
  autoResizeImages: Type.Boolean(),
  resizeOptions: Type.Optional(
    Type.Object({
      maxWidth: Type.Optional(Type.Number()),
      maxHeight: Type.Optional(Type.Number()),
      maxBytes: Type.Optional(Type.Number()),
      jpegQuality: Type.Optional(Type.Number()),
    }),
  ),
});

export type ReadOptions = Readonly<{
  autoResizeImages: boolean;
  resizeOptions?: ReadToolOptions['resizeOptions'];
}>;
