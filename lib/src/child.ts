import { addAbortListener } from 'node:events';
import { join } from 'node:path';
import {
  createAgentSession,
  createExtensionRuntime,
  DefaultResourceLoader,
  loadProjectContextFiles,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type {
  CreateAgentSessionOptions,
  ExtensionContext,
  ResourceLoader,
  AgentSessionEvent,
  ExtensionAPI,
  InlineExtension,
  Skill,
} from '@earendil-works/pi-coding-agent';
import { sessionRetries } from './usage.ts';
import { modelOutcome } from './outcome.ts';

export type ChildKind = 'memory' | 'subagent';

export type ChildRole = {
  name: string;
  model: string | undefined;
  tools: Array<string>;
  prompt: string;
};
type UsageRecord = Parameters<ExtensionAPI['appendUsage']>[0];
export type ChildRequest = {
  role: ChildRole;
  task: string;
  context: ExtensionContext;
  cwd?: string;
  kind: ChildKind;
  pi: ExtensionAPI;
  model?: Model;
  signal: AbortSignal;
  includeContextFiles?: boolean;
  onTool?: (tool: string) => void;
  skills?: Array<Skill>;
};
type Model = NonNullable<ExtensionContext['model']>;
type RegistryModel = Parameters<
  ExtensionContext['modelRegistry']['streamSimple']
>[0];

function isRegistryModel(model: Model): model is RegistryModel {
  return typeof model.api === 'string' && model.api.length > 0;
}

export function resolveModel(
  role: ChildRole,
  context: ExtensionContext,
): Model {
  if (!role.model) {
    if (!context.model) {
      throw new Error(`Select a parent model before running "${role.name}".`);
    }
    return context.model;
  }
  const separator = role.model.indexOf('/');
  const model = context.modelRegistry.find(
    role.model.slice(0, separator),
    role.model.slice(separator + 1),
  );
  if (!model) {
    throw new Error(`Unknown model "${role.model}" for role "${role.name}".`);
  }
  return model;
}

function childResources(
  cwd: string,
  agentDir: string,
  includeContextFiles: boolean,
  role: ChildRole,
  skills: Array<Skill>,
): ResourceLoader {
  const extensions = {
    extensions: [],
    errors: [],
    runtime: createExtensionRuntime(),
  };
  const agentsFiles = includeContextFiles
    ? loadProjectContextFiles({ cwd, agentDir })
    : [];
  return {
    getExtensions: () => extensions,
    getAgentsFiles: () => ({ agentsFiles }),
    getSkills: () => ({ skills, diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getSystemPrompt: () => undefined,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => (role.prompt ? [role.prompt] : []),
    getAppendSystemPromptSources: () => [],
    extendResources: () => undefined,
    reload: () => Promise.resolve(),
  };
}

/** Selects the user's settings that also make sense for a delegated task. */
function childSettings({
  compaction,
  images,
  retry,
  shellCommandPrefix,
  shellPath,
  thinkingBudgets,
}: ReturnType<ExtensionAPI['getSettings']>) {
  return {
    ...(compaction && { compaction }),
    ...(images && { images }),
    ...(retry && { retry }),
    ...(shellCommandPrefix !== undefined && { shellCommandPrefix }),
    ...(shellPath !== undefined && { shellPath }),
    ...(thinkingBudgets && { thinkingBudgets }),
    // A child ends with its task, so keeping its cache warm only costs money.
    cacheWarming: 'off' as const,
  };
}

export async function executeChild(
  {
    role,
    task,
    context,
    cwd: requestedCwd,
    kind,
    pi,
    model = resolveModel(role, context),
    signal,
    includeContextFiles = false,
    onTool,
    skills = [],
  }: ChildRequest,
  extensionFactories: Array<InlineExtension>,
  observe: (event: AgentSessionEvent) => void,
) {
  const startedAt = performance.now();
  const agentDir = getAgentDir();
  const usage: Array<UsageRecord> = [];
  const record = (record: UsageRecord) => {
    usage.push(record);
    pi.appendUsage(record);
  };
  signal.throwIfAborted();
  if (!isRegistryModel(model)) {
    throw new Error('The selected model has no provider API.');
  }
  const cwd = requestedCwd ?? context.cwd;
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
    signal,
  });
  // The child session owns its tools and messages. The parent registry
  // resolves credentials and routes each request, including virtual models.
  const transport =
    model.api === 'pi-virtual' ? 'agent-parent' : model.provider;
  modelRuntime.registerProvider(transport, {
    api: transport,
    ...(transport === model.provider && model.api !== transport
      ? {
          models: [
            {
              id: model.id,
              name: model.name,
              api: transport,
              baseUrl: model.baseUrl,
              input: [...model.input],
              cost: model.cost,
              reasoning: model.reasoning,
              contextWindow: model.contextWindow,
              maxTokens: model.maxTokens,
            },
          ],
        }
      : null),
    apiKey: 'local',
    streamSimple(_model, transcript, options) {
      const {
        apiKey: _key,
        headers: _headers,
        env: _env,
        ...request
      } = options ?? {};
      return context.modelRegistry.streamSimple(model, transcript, request);
    },
  });
  const settingsManager = SettingsManager.inMemory(
    childSettings(pi.getSettings()),
  );
  const resourceLoader = childResources(
    cwd,
    agentDir,
    includeContextFiles,
    role,
    skills,
  );
  if (extensionFactories.length) {
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      extensionFactories,
    });
    await loader.reload();
    const extensions = loader.getExtensions();
    if (
      extensions.errors.length > 0 ||
      extensions.extensions.length !== extensionFactories.length
    ) {
      throw new Error('Pi could not load all child extensions.');
    }
    resourceLoader.getExtensions = () => extensions;
  }
  const options: CreateAgentSessionOptions = {
    cwd,
    agentDir,
    model: { ...model, provider: transport, api: transport },
    modelRuntime,
    tools: role.tools,
    resourceLoader,
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager,
  };
  if (!role.model && context.thinkingLevel !== undefined) {
    options.thinkingLevel = context.thinkingLevel;
  }
  const { session } = await createAgentSession(options);
  try {
    signal.throwIfAborted();
    const activeTools = session.getActiveToolNames();
    if (
      activeTools.length !== role.tools.length ||
      role.tools.some((name) => !activeTools.includes(name))
    ) {
      throw new Error(`Pi could not apply the tool list for "${role.name}".`);
    }
    const abort = () => {
      void session.abort().catch(() => session.dispose());
    };
    using _abortListener = addAbortListener(signal, abort);
    const unsubscribe = session.subscribe((event) => {
      observe(event);
      if (event.type === 'auto_retry_start') {
        sessionRetries(context.sessionManager).child++;
      }
      if (event.type === 'compaction_start' && signal.aborted) {
        session.abortCompaction();
      }
      if (event.type === 'message_end') {
        const message = event.message;
        if (
          (message.role === 'assistant' || message.role === 'toolResult') &&
          message.usage
        ) {
          record({
            kind,
            provider:
              message.role === 'assistant' ? message.provider : model.provider,
            model:
              message.role === 'assistant'
                ? (message.responseModel ?? message.model)
                : 'tool_result',
            usage: message.usage,
            ...(message.role === 'toolResult' ? { note: 'tool' } : null),
          });
        }
      }
      if (event.type === 'compaction_end' && event.result?.usage) {
        record({
          kind,
          provider: model.provider,
          model: model.id,
          usage: event.result.usage,
          note: 'compaction',
        });
      }
      if (event.type === 'agent_start' && signal.aborted) {
        abort();
      }
      if (event.type === 'tool_execution_start' && !signal.aborted) {
        onTool?.(event.toolName);
      }
    });
    try {
      await session.prompt(task, { expandPromptTemplates: false });
    } finally {
      unsubscribe();
    }
    signal.throwIfAborted();
    const reply = session.messages.findLast(
      (message) => message.role === 'assistant',
    );
    if (
      !reply ||
      reply.stopReason === 'pending' ||
      reply.stopReason === 'toolUse'
    ) {
      throw new Error('Child did not return a final response.');
    }
    const outcome = modelOutcome(reply.stopReason);
    if (outcome === 'cancelled' || outcome === 'error') {
      throw new Error(
        reply.errorMessage || `Child request ended with ${reply.stopReason}.`,
      );
    }
    const output = reply.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
    if (!output && outcome === 'success') {
      throw new Error('Child returned no final text.');
    }
    return {
      text: output,
      outcome,
      usage,
      durationMs: performance.now() - startedAt,
    } as const;
  } finally {
    session.dispose();
  }
}

export type ChildResult = Awaited<ReturnType<typeof executeChild>>;
