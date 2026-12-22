import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type {
  Action,
  ActionResult,
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
} from './recorder.ts';
import type { ChildTelemetryOptions, SessionTelemetry } from './session.ts';

type Session = Pick<ExtensionContext, 'sessionManager'>;

const sessions = new WeakMap<Session['sessionManager'], SessionTelemetry>();

/** Makes a session's recorder available to the functions below. */
export function registerSession(
  { sessionManager }: Session,
  telemetry: SessionTelemetry,
) {
  sessions.set(sessionManager, telemetry);
}

export function unregisterSession({ sessionManager }: Session) {
  sessions.delete(sessionManager);
}

export function recordAction(
  { sessionManager }: Partial<Session>,
  action: Action,
  result: ActionResult,
) {
  if (sessionManager) {
    sessions.get(sessionManager)?.action(action, result);
  }
}

export function recordApproval(
  { sessionManager }: Partial<Session>,
  subject: ApprovalSubject,
  result: ApprovalResult,
  decider: ApprovalDecider,
) {
  if (sessionManager) {
    sessions.get(sessionManager)?.approval(subject, result, decider);
  }
}

export function startChildTelemetry(
  { sessionManager }: Session,
  options: ChildTelemetryOptions,
) {
  return sessions.get(sessionManager)?.child(options);
}

export function startVerification(
  { sessionManager }: Session,
  startedAt: number,
) {
  return sessions.get(sessionManager)?.startVerification(startedAt);
}
