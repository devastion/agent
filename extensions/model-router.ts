import { isFileMutationTool } from '@devastion/lib/files';
import type {
  ExtensionAPI,
  ExtensionContext,
  ModelRoute,
  ModelRouteRequest,
} from '@earendil-works/pi-coding-agent';

export interface RouterState {
  readonly phase: 'plan' | 'build';
}

type RouterModels = Readonly<Record<RouterState['phase'], string>>;

function hasEdited({ messages }: ModelRouteRequest<RouterState>): boolean {
  const response = messages.findLastIndex(({ role }) => role === 'assistant');
  return messages
    .slice(response + 1)
    .some(
      (message) =>
        message.role === 'toolResult' &&
        isFileMutationTool(message.toolName) &&
        !message.isError,
    );
}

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

      state: request.state?.phase === phase ? request.state : { phase },
    };
  }

  if (request.reason === 'direct' || request.state?.phase === 'build') {
    return to('build');
  }
  return to(request.state && hasEdited(request) ? 'build' : 'plan');
}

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

    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    route: (request, context) =>
      routeRequest(request, context, { plan, build }),
  });
}
