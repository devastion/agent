import { addAbortListener } from 'node:events';
import { isRecord } from '@devastion/lib';
import {
  createAgentSession,
  createExtensionRuntime,
  DefaultResourceLoader,
  loadProjectContextFiles,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type {
  CreateAgentSessionOptions,
  ExtensionContext,
  ResourceLoader,
} from '@earendil-works/pi-coding-agent';
import { sandboxExtension } from '../sandbox/index.ts';
import type { Sandbox } from '../sandbox/runtime.ts';
import type { SessionTelemetry } from '../telemetry/session.ts';
import type { Role } from './roles.ts';

type Model = NonNullable<ExtensionContext['model']>;

export function resolveModel(role: Role, context: ExtensionContext): Model {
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
  role: Role,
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
    getSkills: () => ({ skills: [], diagnostics: [] }),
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

export async function runChild(
  role: Role,
  task: string,
  model: Model,
  context: ExtensionContext,
  agentDir: string,
  includeContextFiles: boolean,
  blockImages: boolean,
  signal: AbortSignal,
  onTool: (name: string) => void,
  telemetry?: SessionTelemetry,
  sandbox?: Sandbox,
): Promise<string> {
  signal.throwIfAborted();
  const { cwd } = context;
  // Pi exposes the registry to extensions but keeps its runtime private in
  // the types. Use the same instance so credentials and routers stay intact.
  const registry: unknown = context.modelRegistry;
  const modelRuntime = isRecord(registry) ? registry['runtime'] : undefined;
  // oxlint-disable-next-line @nkzw/no-instanceof -- Check that this is Pi's actual runtime instance.
  if (!(modelRuntime instanceof ModelRuntime)) {
    throw new Error('Pi did not expose the parent model runtime.');
  }
  const settingsManager = SettingsManager.inMemory({ images: { blockImages } });
  const resourceLoader = childResources(
    cwd,
    agentDir,
    includeContextFiles,
    role,
  );
  if (sandbox) {
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      extensionFactories: [sandboxExtension(sandbox, context)],
    });
    await loader.reload();
    const extensions = loader.getExtensions();
    if (extensions.errors.length > 0 || extensions.extensions.length !== 1) {
      throw new Error('Pi could not load the subagent sandbox.');
    }
    resourceLoader.getExtensions = () => extensions;
  }
  const options: CreateAgentSessionOptions = {
    cwd,
    agentDir,
    model,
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
      if (
        event.type === 'turn_start' ||
        event.type === 'message_end' ||
        event.type === 'tool_execution_start' ||
        event.type === 'tool_execution_end'
      ) {
        telemetry?.observe(event, signal.aborted);
      }
      if (event.type === 'agent_start' && signal.aborted) {
        abort();
      }
      if (event.type === 'tool_execution_start' && !signal.aborted) {
        onTool(event.toolName);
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
    if (reply?.stopReason === 'error' || reply?.stopReason === 'aborted') {
      throw new Error(
        reply.errorMessage || `Child request ended with ${reply.stopReason}.`,
      );
    }
    const output = reply?.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
    if (!output) {
      throw new Error('Child returned no final text.');
    }
    return output;
  } finally {
    session.dispose();
  }
}
