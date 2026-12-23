import { reviewChoice } from './interview-review.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost } from './overlay.ts';

/** Asks before an action that is hard to undo. Starts on Cancel. */
export function confirmAction(
  host: OverlayHost,
  {
    title,
    body,
    action,
    signal,
  }: {
    title: string;
    body: string;
    /** Names what happens, such as "Delete checkpoint". */
    action: string;
    signal?: AbortSignal | undefined;
  },
): Promise<boolean> {
  return overlay(
    host,
    { size: overlaySizes.viewer, signal, fallback: false, focus: true },
    (env, done) =>
      reviewChoice(
        env,
        {
          id: 'confirm',
          kind: 'single',
          prompt: body,
          options: [
            { id: 'cancel', label: 'Cancel' },
            { id: 'confirm', label: action },
          ],
        },
        { title },
        (result) =>
          done(
            result.status === 'submitted' &&
              result.answers.some(
                (answer) =>
                  answer.kind === 'answered' &&
                  answer.values.some(
                    (value) =>
                      value.kind === 'option' && value.optionId === 'confirm',
                  ),
              ),
          ),
      ),
  );
}
