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

const builds = new WeakMap<ExtensionContext['sessionManager'], string>();

export function findModel(
  context: Pick<ExtensionContext, 'modelRegistry'>,
  name: string,
) {
  const separator = name.indexOf('/');
  return context.modelRegistry.find(
    name.slice(0, separator),
    name.slice(separator + 1),
  );
}

// Pi routes direct requests through build. Resolve before sizing a child session
// or attributing a summary, independently of the last assistant response.
export function directModel(
  context: ExtensionContext,
  selected: ExtensionContext['model'],
) {
  if (
    selected?.api !== 'pi-virtual' ||
    selected.provider !== 'agent' ||
    selected.id !== 'auto'
  ) {
    return selected;
  }
  const build = builds.get(context.sessionManager);
  return build ? findModel(context, build) : selected;
}

function hasEdited({ messages }: ModelRouteRequest<RouterState>): boolean {
  const response = messages.findLastIndex(({ role }) => role === 'assistant');
  return messages
    .slice(response + 1)
    .some(
      (message) =>
        message.role === 'toolResult' &&
        ((!message.isError && isFileMutationTool(message.toolName)) ||
          message.nestedCalls?.calls.some(
            ({ name, status }) => status === 'ok' && isFileMutationTool(name),
          )),
    );
}

export function routeRequest(
  request: ModelRouteRequest<RouterState>,
  context: Pick<ExtensionContext, 'modelRegistry'>,
  models: RouterModels,
): ModelRoute<RouterState> {
  function to(phase: RouterState['phase']): ModelRoute<RouterState> {
    const name = models[phase];
    const model = findModel(context, name);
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
  pi.on('session_start', (_event, context) => {
    builds.set(context.sessionManager, build);
  });
  pi.on('session_shutdown', (_event, context) => {
    builds.delete(context.sessionManager);
  });
  pi.registerVirtualModel<RouterState>({
    provider: 'agent',
    id: 'auto',
    name: 'Auto (plan and build)',

    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    route: (request, context) =>
      routeRequest(request, context, { plan, build }),
  });
}
