/** What a sandbox approval was for. */
export type ApprovalSubject =
  | 'network'
  | 'command'
  | 'overwrite'
  | 'restore'
  | 'private_file';

/** How an approval request was settled. */
export type ApprovalResult = 'approved' | 'denied' | 'cancelled';

/** Who or what settled an approval. */
export type ApprovalDecider =
  | 'user'
  | 'yolo'
  | 'policy'
  | 'no_approver'
  | 'preview_limit';
