export type ChoiceQuestion = {
  kind: 'single' | 'multiple';
  options: ReadonlyArray<{ id: string; label: string }>;
  allowCustom?: boolean | undefined;
  recommendedOptionId?: string | undefined;
};

export type InterviewQuestion = {
  id: string;
  prompt: string;
  optional?: boolean | undefined;
} & ({ kind: 'text' } | ChoiceQuestion);

export type ChoiceReview = {
  title: string;

  original?: string;
};

export type AnswerValue =
  | { kind: 'option'; optionId: string }
  | { kind: 'custom' | 'text'; text: string };

export type InterviewAnswer = { questionId: string } & (
  | { kind: 'answered'; values: Array<AnswerValue> }
  | { kind: 'skipped' }
);

export type InterviewResult =
  | { status: 'submitted'; answers: Array<InterviewAnswer> }
  | { status: 'cancelled' };
