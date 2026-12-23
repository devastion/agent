import type {
  AgentToolResult,
  BashOperations,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { OverlayHost } from './ui/overlay.ts';

/** The session that answers approval requests. */
export type Approver = {
  sessionManager?: ExtensionContext['sessionManager'];
  hasUI: boolean;
  mode?: ExtensionContext['mode'];
  ui: Pick<ExtensionContext['ui'], 'confirm'> & Partial<OverlayHost['ui']>;
};

export type SandboxFileOperation =
  | 'read'
  | 'edit'
  | 'write'
  | 'grep'
  | 'find'
  | 'ls'
  | 'snapshot'
  | 'restore';

const sandboxFileOperations: ReadonlySet<string> = new Set([
  'read',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  'snapshot',
  'restore',
]);

export function isSandboxFileOperation(
  name: string,
): name is SandboxFileOperation {
  return sandboxFileOperations.has(name);
}

/** What extensions can do through an active sandbox. */
export interface Sandbox {
  redactor: {
    mask(text: string): string;
    data<T>(value: T): T;
  };
  shell(approver: Approver): BashOperations;
  file<Details>(
    name: SandboxFileOperation,
    args: unknown,
    cwd: string,
    approver: Approver,
    signal?: AbortSignal,
  ): Promise<AgentToolResult<Details>>;
}
