import { isFileMutation } from '@devastion/lib';
import type {
  ExtensionAPI,
  ExtensionContext,
  ModelRoute,
  ModelRouteRequest,
} from '@earendil-works/pi-coding-agent';

/** The phase of a session. Pi stores it on the session branch. */
export interface RouterState {
  readonly phase: 'plan' | 'build';
}

type RouterModels = Readonly<Record<RouterState['phase'], string>>;

/** Whether the latest response changed a file. */
function hasEdited({ messages }: ModelRouteRequest<RouterState>): boolean {
  const response = messages.findLastIndex(({ role }) => role === 'assistant');
  return messages
    .slice(response + 1)
    .some(
      (message) =>
        message.role === 'toolResult' &&
        isFileMutation(message.toolName) &&
        !message.isError,
    );
}

/**
 * Plans on one model and builds on another. The session moves once, after the
 * first successful edit, so it loses its prompt cache only once.
 */
export function routeRequest(
  request: ModelRouteRequest<RouterState>,
  context: Pick<ExtensionContext, 'modelRegistry'>,
  models: RouterModels,
): ModelRoute<RouterState> {
  function to(phase: RouterState['phase']): ModelRoute<RouterState> {
    const name = models[phase];
    const separator = name.indexOf('/');
    const model = context.modelRegistry.find(
      name.slice(0, separator),
      name.slice(separator + 1),
    );
    if (!model) {
      throw new Error(`Unknown model "${name}" in the router.${phase} option.`);
    }
    return {
      model,
      thinkingLevel: request.thinkingLevel,
      // Pi stores each new object, so return one only when the phase changes.
      state: request.state?.phase === phase ? request.state : { phase },
    };
  }

  // Summaries and subagents come without a phase.
  if (request.reason === 'direct' || request.state?.phase === 'build') {
    return to('build');
  }
  return to(request.state && hasEdited(request) ? 'build' : 'plan');
}

/** Adds the `agent/auto` model when both of its models are configured. */
export default function router(
  pi: ExtensionAPI,
  { plan, build }: { plan?: string | null; build?: string | null } = {},
): void {
  if (!plan || !build) {
    return;
  }
  pi.registerVirtualModel<RouterState>({
    provider: 'agent',
    id: 'auto',
    name: 'Auto (plan and build)',
    // Pi fits the level to the model that answers.
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    route: (request, context) =>
      routeRequest(request, context, { plan, build }),
  });
}
