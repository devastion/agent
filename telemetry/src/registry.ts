import type {
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
} from '@devastion/lib';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Action, ActionResult } from './recorder.ts';
import type { ChildTelemetryOptions, SessionTelemetry } from './session.ts';

type Session = Pick<ExtensionContext, 'sessionManager'>;

const sessions = new WeakMap<Session['sessionManager'], SessionTelemetry>();

/** Runs a recording step whose failure must not reach the work it describes. */
function attempt<Result>(record: () => Result) {
  try {
    return record();
  } catch {
    return undefined;
  }
}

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

export function sessionTimeline({ sessionManager }: Session) {
  return sessions.get(sessionManager)?.timeline;
}

export function recordAction(
  { sessionManager }: Partial<Session>,
  action: Action,
  result: ActionResult,
) {
  if (sessionManager) {
    attempt(() => sessions.get(sessionManager)?.action(action, result));
  }
}

export function recordApproval(
  { sessionManager }: Partial<Session>,
  subject: ApprovalSubject,
  result: ApprovalResult,
  decider: ApprovalDecider,
) {
  if (sessionManager) {
    attempt(() =>
      sessions.get(sessionManager)?.approval(subject, result, decider),
    );
  }
}

export function startChildTelemetry(
  { sessionManager }: Session,
  options: ChildTelemetryOptions,
) {
  const child = attempt(() => sessions.get(sessionManager)?.child(options));
  return (
    child && {
      observe(...args: Parameters<SessionTelemetry['observe']>) {
        attempt(() => child.observe(...args));
      },
      finish(...args: Parameters<SessionTelemetry['finish']>) {
        attempt(() => child.finish(...args));
      },
    }
  );
}

export function startVerification(
  { sessionManager }: Session,
  startedAt: number,
) {
  const finish = attempt(() =>
    sessions.get(sessionManager)?.startVerification(startedAt),
  );
  return (
    finish &&
    ((...args: Parameters<typeof finish>) => {
      attempt(() => finish(...args));
    })
  );
}
