export type ApprovalSubject =
  | 'network'
  | 'command'
  | 'overwrite'
  | 'restore'
  | 'private_file';

export type ApprovalResult = 'approved' | 'denied' | 'cancelled';

export type ApprovalDecider =
  | 'user'
  | 'yolo'
  | 'policy'
  | 'no_approver'
  | 'preview_limit';
