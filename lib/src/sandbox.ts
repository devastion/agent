import type {
  AgentToolResult,
  BashOperations,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { ServerProcess } from './process-group.ts';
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
  /** `onStart` runs after any approval, when the command begins. */
  shell(
    approver: Approver,
    network?: boolean,
    onStart?: () => void,
  ): BashOperations;
  /** Starts a program that keeps running, offline and without an approval. */
  server(
    program: string,
    args: ReadonlyArray<string>,
    cwd: string,
  ): ServerProcess;
  file<Details>(
    name: SandboxFileOperation,
    args: unknown,
    cwd: string,
    approver: Approver,
    signal?: AbortSignal,
  ): Promise<AgentToolResult<Details>>;
}
