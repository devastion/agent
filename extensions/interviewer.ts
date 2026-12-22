import { recordAction } from './telemetry/index.ts';
import { displayLabel, askUser } from '@devastion/lib/ui';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { Check } from 'typebox/value';

const questionFields = {
  id: Type.String({ minLength: 1 }),
  prompt: Type.String({ minLength: 1 }),
  optional: Type.Optional(Type.Boolean()),
};
const parameters = Type.Object({
  questions: Type.Array(
    Type.Union([
      Type.Object({ ...questionFields, kind: Type.Literal('text') }),
      Type.Object({
        ...questionFields,
        kind: Type.Union([Type.Literal('single'), Type.Literal('multiple')]),
        options: Type.Array(
          Type.Object({
            id: Type.String({ minLength: 1 }),
            label: Type.String({ minLength: 1 }),
          }),
          { minItems: 1 },
        ),
        allowCustom: Type.Optional(Type.Boolean()),
        recommendedOptionId: Type.Optional(Type.String()),
      }),
    ]),
    { minItems: 1 },
  ),
});

function addId(ids: Set<string>, id: string, field: string) {
  if (!id.trim() || ids.has(id)) {
    throw new Error(`${field} IDs must be nonblank and unique.`);
  }
  ids.add(id);
}

function validate(args: Static<typeof parameters>) {
  if (!Check(parameters, args)) {
    throw new Error(
      'Provide at least one valid question and options for each choice question.',
    );
  }
  const questionIds = new Set<string>();
  for (const [index, question] of args.questions.entries()) {
    addId(questionIds, question.id, 'Question');
    const name = `Question ${index + 1}`;
    if (!displayLabel(question.prompt)) {
      throw new Error(`${name} must have a nonblank prompt.`);
    }
    if (question.kind === 'text') {
      continue;
    }
    const optionIds = new Set<string>();
    for (const option of question.options) {
      addId(optionIds, option.id, `${name} option`);
      if (!displayLabel(option.label)) {
        throw new Error(`${name} must have nonblank option labels.`);
      }
    }
    if (
      question.recommendedOptionId !== undefined &&
      !optionIds.has(question.recommendedOptionId)
    ) {
      throw new Error(`${name} must recommend an option from its list.`);
    }
  }
}

export default function interviewer(pi: ExtensionAPI) {
  const shutdown = new AbortController();
  pi.on('session_shutdown', () => shutdown.abort());

  // Without the terminal UI the model could only waste a turn on this tool.
  pi.on('session_start', (_event, { mode, hasUI }) => {
    if (mode !== 'tui' || !hasUI) {
      return;
    }
    pi.registerTool({
      name: 'ask_user',
      label: 'Ask user',
      description:
        'Ask the user one or more questions in the interactive terminal. Use kind "text" for free text, "single" for one choice, or "multiple" for one or more choices. Each question needs a unique ID and a prompt. Give each choice option an ID and label. Set optional to let the user skip a question, allowCustom to accept an answer outside the choices, and recommendedOptionId to mark a suggested option.',
      parameters,
      executionMode: 'sequential',
      // Scripts must not prompt the user.
      exposure: 'model-only',
      promptSnippet: 'Ask the user one or more questions in the terminal',
      async execute(_id, args, callSignal, _update, context) {
        validate(args);
        const signal = AbortSignal.any([
          shutdown.signal,
          ...[callSignal, context.signal].filter(
            (source) => source !== undefined,
          ),
        ]);
        const details = await askUser(context, args.questions, signal);
        recordAction(
          context,
          'interview',
          details.status === 'submitted' &&
            details.answers.some((answer) => answer.kind === 'skipped')
            ? 'partial'
            : details.status,
        );
        return {
          content: [{ type: 'text', text: JSON.stringify(details) }],
          details,
        };
      },
    });
  });
}
