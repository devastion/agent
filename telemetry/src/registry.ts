import type {
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
} from '@devastion/lib/permissions';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Action, ActionResult } from './recorder.ts';
import type { ChildTelemetryOptions, SessionTelemetry } from './session.ts';

type Session = Pick<ExtensionContext, 'sessionManager'>;

const sessions = new WeakMap<Session['sessionManager'], SessionTelemetry>();

function attempt<Result>(record: () => Result) {
  try {
    return record();
  } catch {
    return undefined;
  }
}

export function registerSession(context: Session, telemetry: SessionTelemetry) {
  attempt(() => sessions.set(context.sessionManager, telemetry));
}

export function unregisterSession(context: Session) {
  attempt(() => sessions.delete(context.sessionManager));
}

function lookup(context: Partial<Session>) {
  const manager = context.sessionManager;
  return manager && sessions.get(manager);
}

export function sessionTimeline(context: Session) {
  return attempt(() => lookup(context)?.timeline);
}

export function recordAction(
  context: Partial<Session>,
  action: Action,
  result: ActionResult,
) {
  attempt(() => lookup(context)?.action(action, result));
}

export function recordApproval(
  context: Partial<Session>,
  subject: ApprovalSubject,
  result: ApprovalResult,
  decider: ApprovalDecider,
) {
  attempt(() => lookup(context)?.approval(subject, result, decider));
}

export function startChildTelemetry(
  context: Session,
  options: ChildTelemetryOptions,
) {
  const child = attempt(() => lookup(context)?.child(options));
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

export function startVerification(context: Session, startedAt: number) {
  const finish = attempt(() => lookup(context)?.startVerification(startedAt));
  return (
    finish &&
    ((...args: Parameters<typeof finish>) => {
      attempt(() => finish(...args));
    })
  );
}
