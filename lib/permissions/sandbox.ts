import type {
  AgentToolResult,
  BashOperations,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { ServerProcess } from '../execution/process-group.ts';
import type { OverlayHost } from '../ui/overlay.ts';

export type ApprovalContext = {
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

export interface Sandbox {
  redactor: {
    mask(text: string): string;
    data<T>(value: T): T;
  };

  shell(
    approver: ApprovalContext,
    network?: boolean,
    onStart?: () => void,
  ): BashOperations;

  server(
    program: string,
    args: ReadonlyArray<string>,
    cwd: string,
  ): ServerProcess;
  file<Details>(
    name: SandboxFileOperation,
    args: unknown,
    cwd: string,
    approver: ApprovalContext,
    signal?: AbortSignal,
  ): Promise<AgentToolResult<Details>>;
}
