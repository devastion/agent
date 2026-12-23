export function outcomeFromStopReason(reason: string) {
  switch (reason) {
    case 'error':
      return 'error';
    case 'aborted':
      return 'cancelled';
    case 'length':
      return 'truncated';
    case 'deferred':
      return 'deferred';
    default:
      return 'success';
  }
}
