import type { InlineExtension } from '@earendil-works/pi-coding-agent';

import editor from './editor/index.ts';
import subagents from './subagents/index.ts';
import telemetry from './telemetry/index.ts';

export const extensions: Array<InlineExtension> = [
  editor,
  subagents,
  telemetry,
];
