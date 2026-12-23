export const workerProbeArgument = '--probe';
export const workerPrepareMutationArgument = '--prepare-mutation';
export const workerCommitSignal = 'commit';

export type PathAccess = {
  read: 'allowed' | 'denied' | 'missing' | 'unknown';
  target?: string;
};
