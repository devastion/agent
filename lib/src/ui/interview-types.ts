export type ChoiceQuestion = {
  kind: 'single' | 'multiple';
  options: ReadonlyArray<{ id: string; label: string }>;
  allowCustom?: boolean | undefined;
  recommendedOptionId?: string | undefined;
};

export type Question = {
  id: string;
  prompt: string;
  optional?: boolean | undefined;
} & ({ kind: 'text' } | ChoiceQuestion);

export type Review = {
  title: string;
  /** The text that a draft came from. Without it, the view is a confirmation. */
  original?: string;
};

export type Value =
  | { kind: 'option'; optionId: string }
  | { kind: 'custom' | 'text'; text: string };

export type Answer = { questionId: string } & (
  | { kind: 'answered'; values: Array<Value> }
  | { kind: 'skipped' }
);

export type InterviewResult =
  | { status: 'submitted'; answers: Array<Answer> }
  | { status: 'cancelled' };
