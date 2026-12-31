import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Database from "@tauri-apps/plugin-sql";
import {
  buildServerArgs,
  computeServerConfigHash,
  DEFAULT_BINARY_PATH,
  extractModelName,
  getDefaultParams,
  isRouterMode,
  ParamValue,
  ParamValues,
  SAMPLING_PARAMS,
  SERVER_STARTUP_PARAMS,
} from "./config/llamaParams";
import {
  createPersona,
  deletePersona,
  duplicatePersona,
  listPersonas,
  Persona,
  PersonaInput,
  updatePersona,
} from "./db/personas";
import {
  ChatMessage,
  createMessage,
  createSession,
  deleteMessagesAfter,
  deleteSession,
  listMessages,
  listSessions,
  SessionRow,
  updateMessageContent,
  updateSessionMeta,
} from "./db/chat";
import {
  buildSkillsSystemAppendix,
  createSkill,
  deleteSkill,
  listSkills,
  Skill,
  SkillInput,
  updateSkill,
} from "./db/skills";
import {
  createCustomTool,
  CustomTool,
  CustomToolInput,
  deleteCustomTool,
  interpolateUrlTemplate,
  listCustomTools,
  updateCustomTool,
} from "./db/customTools";
import {
  AGENT_TOOLS,
  agentToolRequiresApproval,
  executeAgentTool,
  isAgentToolName,
} from "./lib/agentTools";
import {
  BUILTIN_TOOLS,
  executeBuiltinTool,
  isBuiltinToolName,
} from "./lib/builtinTools";
import {
  ApiChatMessage,
  ApiToolCall,
  ApiToolDef,
  normalizeMessagesForChat,
  ReasoningBudgetPreset,
  streamChatCompletion,
} from "./lib/chatStream";
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  McpConnectResult,
  McpServer,
  McpServerInput,
  McpToolInfo,
  updateMcpServer,
} from "./db/mcp";
import {
  fetchModels,
  loadRouterModel,
  matchModelIdFromPath,
  RouterModel,
  unloadRouterModel,
  waitForModelStatus,
} from "./lib/modelsApi";
import { ChatWorkspace, ToolExecutionCard } from "./components/ChatWorkspace";
import { McpManager } from "./components/McpManager";
import { SkillsManager } from "./components/SkillsManager";
import { PersonaManager } from "./components/PersonaManager";
import { SettingsPanel } from "./components/SettingsPanel";
import "./App.css";

const DB_URL = "sqlite:llama-forge.db";
const DEFAULT_PORT = 9931;
const EXPECTED_TABLES = [
  "server_profiles",
  "personas",
  "sessions",
  "messages",
] as const;

type TableRow = { name: string };
type DbStatus =
  | { state: "checking" }
  | { state: "connected"; missing: string[] }
  | { state: "error"; message: string };

type LlamaStatus = "stopped" | "starting" | "running" | "error";
type LlamaStatusResponse = {
  status: LlamaStatus;
  pid: number | null;
  active_config_hash: string | null;
  port: number | null;
  last_error: string | null;
};

type LlamaLogPayload = {
  stream: "stdout" | "stderr" | "system";
  line: string;
};

type PersonaNotice = {
  kind: "restart" | "applied";
  message: string;
};

type Tab = "chat" | "personas" | "skills" | "mcp" | "settings";

type RuntimeDefaults = {
  os: string;
  binary_path: string;
  models_dir: string;
  device: string;
};

type PendingToolRun = {
  sessionId: string;
  apiMessages: ApiChatMessage[];
  toolCall: ApiToolCall;
  kind: "mcp" | "agent" | "custom";
  toolInfo: McpToolInfo | null;
  server: McpServer | null;
  customTool: CustomTool | null;
  agentRoot: string | null;
};

function App() {
  const [activeTab, setActiveTab] = useState<Tab>("chat");
  const [dbStatus, setDbStatus] = useState<DbStatus>({ state: "checking" });
  const [binaryPath, setBinaryPath] = useState(DEFAULT_BINARY_PATH);
  const [modelPath, setModelPath] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [serverFlags, setServerFlags] = useState<ParamValues>(() =>
    getDefaultParams(SERVER_STARTUP_PARAMS),
  );
  const [samplerParams, setSamplerParams] = useState<ParamValues>(() =>
    getDefaultParams(SAMPLING_PARAMS),
  );
  const [startedConfigHash, setStartedConfigHash] = useState<string | null>(
    null,
  );
  const [runningServerFlags, setRunningServerFlags] =
    useState<ParamValues | null>(null);
  const [server, setServer] = useState<LlamaStatusResponse>({
    status: "stopped",
    pid: null,
    active_config_hash: null,
    port: null,
    last_error: null,
  });

  // Personas
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string | null>(null);
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [personaNotice, setPersonaNotice] = useState<PersonaNotice | null>(null);

  // Chat sessions, models & streaming
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<RouterModel[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [reasoningBudget, setReasoningBudget] =
    useState<ReasoningBudgetPreset>("off");
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Skills, Custom Tools, Agent Mode & Built-in Tools (built-in tools default OFF)
  const [skills, setSkills] = useState<Skill[]>([]);
  const [customTools, setCustomTools] = useState<CustomTool[]>([]);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [attachedSkillIds, setAttachedSkillIds] = useState<string[]>([]);
  const [enabledBuiltinToolIds, setEnabledBuiltinToolIds] = useState<string[]>(
    [],
  );
  const [disabledMcpToolNames, setDisabledMcpToolNames] = useState<string[]>(
    [],
  );
  const [agentModeEnabled, setAgentModeEnabled] = useState(false);
  const [agentRootPath, setAgentRootPath] = useState("");

  // MCP
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [mcpToolsByServer, setMcpToolsByServer] = useState<
    Record<string, McpToolInfo[]>
  >({});
  const [connectedMcpIds, setConnectedMcpIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [toolCards, setToolCards] = useState<ToolExecutionCard[]>([]);
  const pendingToolsRef = useRef<Record<string, PendingToolRun>>({});

  // Logs & UI
  const [logs, setLogs] = useState<LlamaLogPayload[]>([]);
  const [busy, setBusy] = useState(false);

  const routerMode = useMemo(() => isRouterMode(serverFlags), [serverFlags]);
  const currentConfigHash = useMemo(
    () => computeServerConfigHash(modelPath, serverFlags),
    [modelPath, serverFlags],
  );

  const isServerActive =
    server.status === "running" || server.status === "starting";
  const isConfigDirty =
    isServerActive &&
    startedConfigHash !== null &&
    currentConfigHash !== startedConfigHash;

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) ?? null,
    [personas, activePersonaId],
  );

  const activeAlwaysSkills = useMemo(
    () =>
      skills.filter(
        (s) =>
          s.enabled &&
          s.trigger_mode === "always" &&
          s.instructions.trim().length > 0,
      ),
    [skills],
  );

  const availableMcpTools = useMemo<McpToolInfo[]>(() => {
    const allowedIds = activePersona?.enabled_mcp_ids ?? [];
    const filterByPersona = allowedIds.length > 0;
    const out: McpToolInfo[] = [];
    for (const srv of mcpServers) {
      if (!srv.enabled || !connectedMcpIds.has(srv.id)) continue;
      if (filterByPersona && !allowedIds.includes(srv.id)) continue;
      const tools = mcpToolsByServer[srv.id] ?? [];
      out.push(...tools);
    }
    return out;
  }, [mcpServers, connectedMcpIds, mcpToolsByServer, activePersona]);

  const loadData = useCallback(async () => {
    try {
      const [
        loadedPersonas,
        loadedSessions,
        loadedMcp,
        loadedSkills,
        loadedCustomTools,
      ] = await Promise.all([
        listPersonas(),
        listSessions(),
        listMcpServers(),
        listSkills(),
        listCustomTools(),
      ]);
      setPersonas(loadedPersonas);
      setSessions(loadedSessions);
      setMcpServers(loadedMcp);
      setSkills(loadedSkills);
      setCustomTools(loadedCustomTools);
      setPersonaError(null);
      setMcpError(null);
      setSkillError(null);
      if (loadedSessions.length > 0) {
        setActiveSessionId((prev) => prev ?? loadedSessions[0].id);
      }
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const checkDatabase = useCallback(async () => {
    setDbStatus({ state: "checking" });
    try {
      const db = await Database.load(DB_URL);
      const rows = await db.select<TableRow[]>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      );
      const tables = rows.map((r) => r.name);
      const missing = EXPECTED_TABLES.filter((t) => !tables.includes(t));
      setDbStatus({ state: "connected", missing });
      if (missing.length === 0) {
        await loadData();
      }
    } catch (err) {
      setDbStatus({
        state: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }, [loadData]);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await invoke<LlamaStatusResponse>("get_llama_status");
      setServer(status);
      if (status.status === "stopped" || status.status === "error") {
        setStartedConfigHash(null);
        setRunningServerFlags(null);
      }
    } catch {
      // Ignore outside Tauri runtime
    }
  }, []);

  useEffect(() => {
    void checkDatabase();
    void refreshStatus();
    void invoke<RuntimeDefaults>("get_runtime_defaults")
      .then((defaults) => {
        if (defaults.os === "windows" || defaults.os === "macos") {
          setBinaryPath(defaults.binary_path);
          setServerFlags((prev) => ({
            ...prev,
            models_dir: defaults.models_dir,
            device: defaults.device,
          }));
        }
      })
      .catch(() => {
        // Ignore outside Tauri runtime
      });

    const unlistenPromise = listen<LlamaLogPayload>("llama-log", (event) => {
      setLogs((prev) => [...prev.slice(-499), event.payload]);
    });

    const interval = window.setInterval(() => {
      void refreshStatus();
    }, 2000);

    return () => {
      window.clearInterval(interval);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [checkDatabase, refreshStatus]);

  const refreshModels = useCallback(
    async (portOverride?: number) => {
      const targetPort = portOverride ?? server.port ?? DEFAULT_PORT;
      try {
        const fetched = await fetchModels(targetPort);
        setModels(fetched);
        setActiveModelId((current) => {
          if (current && fetched.some((m) => m.id === current)) {
            return current;
          }
          const fromPersona = matchModelIdFromPath(
            activePersona?.model_path || modelPath,
            fetched,
          );
          return fromPersona ?? fetched[0]?.id ?? null;
        });
      } catch (err) {
        setChatError(
          err instanceof Error
            ? err.message
            : "Failed to fetch /v1/models from llama-server",
        );
      }
    },
    [server.port, activePersona, modelPath],
  );

  useEffect(() => {
    if (server.status === "running") {
      void refreshModels(server.port ?? DEFAULT_PORT);
    } else if (server.status === "stopped" || server.status === "error") {
      setModels([]);
    }
  }, [server.status, server.port, refreshModels]);

  const handleLoadModel = useCallback(
    async (modelId: string) => {
      const targetPort = server.port ?? DEFAULT_PORT;
      setModels((prev) =>
        prev.map((m) => (m.id === modelId ? { ...m, status: "loading" } : m)),
      );
      try {
        const result = await loadRouterModel(targetPort, modelId);
        setActiveModelId(modelId);
        if (result === "already_loaded") {
          setModels((prev) =>
            prev.map((m) =>
              m.id === modelId ? { ...m, status: "loaded" } : m,
            ),
          );
          await refreshModels(targetPort);
          return;
        }
        const latest = await waitForModelStatus(
          targetPort,
          modelId,
          "loaded",
          (polled) => setModels(polled),
          60_000,
        );
        if (latest.length > 0) {
          setModels(latest);
        } else {
          await refreshModels(targetPort);
        }
      } catch (err) {
        await refreshModels(targetPort);
        throw err;
      }
    },
    [server.port, refreshModels],
  );

  const handleUnloadModel = useCallback(
    async (modelId: string) => {
      const targetPort = server.port ?? DEFAULT_PORT;
      try {
        const result = await unloadRouterModel(targetPort, modelId);
        if (result === "already_unloaded") {
          setModels((prev) =>
            prev.map((m) =>
              m.id === modelId ? { ...m, status: "unloaded" } : m,
            ),
          );
          await refreshModels(targetPort);
          return;
        }
        const latest = await waitForModelStatus(
          targetPort,
          modelId,
          "unloaded",
          (polled) => setModels(polled),
          15_000,
        );
        if (latest.length > 0) {
          setModels(latest);
        } else {
          await refreshModels(targetPort);
        }
      } catch (err) {
        await refreshModels(targetPort);
        throw err;
      }
    },
    [server.port, refreshModels],
  );

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    void listMessages(activeSessionId)
      .then((loaded) => {
        if (!cancelled) setMessages(loaded);
      })
      .catch((err) => {
        if (!cancelled) {
          setChatError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId]);

  const handleServerFlagChange = useCallback(
    (key: string, value: ParamValue) => {
      setServerFlags((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleSamplerParamChange = useCallback(
    (key: string, value: ParamValue) => {
      setSamplerParams((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleStart = async () => {
    setBusy(true);
    setPersonaNotice(null);
    const launchHash = currentConfigHash;
    const launchFlags = { ...serverFlags };
    const args = buildServerArgs(launchFlags);
    setStartedConfigHash(launchHash);
    setRunningServerFlags(launchFlags);
    setServer((prev) => ({ ...prev, status: "starting", last_error: null }));
    try {
      const res = await invoke<LlamaStatusResponse>("start_llama_server", {
        binaryPath,
        modelPath,
        port: DEFAULT_PORT,
        args,
      });
      setServer(res);
    } catch (err) {
      setStartedConfigHash(null);
      setRunningServerFlags(null);
      setServer((prev) => ({
        ...prev,
        status: "error",
        last_error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setBusy(false);
      void refreshStatus();
    }
  };

  const handleStop = async () => {
    abortRef.current?.abort();
    setBusy(true);
    try {
      const res = await invoke<LlamaStatusResponse>("stop_llama_server");
      setServer(res);
      setStartedConfigHash(null);
      setRunningServerFlags(null);
    } catch (err) {
      setServer((prev) => ({
        ...prev,
        status: "error",
        last_error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setBusy(false);
    }
  };

  const handleRestart = async () => {
    await handleStop();
    await handleStart();
  };

  const handleActivatePersona = async (persona: Persona) => {
    const personaHash = computeServerConfigHash(
      persona.model_path,
      persona.server_flags,
    );

    setActivePersonaId(persona.id);
    setModelPath(persona.model_path);
    setSystemPrompt(persona.system_prompt);
    setServerFlags({ ...persona.server_flags });
    setSamplerParams({ ...persona.sampler_params });
    if (models.length > 0) {
      const matched = matchModelIdFromPath(persona.model_path, models);
      if (matched) setActiveModelId(matched);
    } else if (persona.model_path.trim()) {
      setActiveModelId(extractModelName(persona.model_path));
    }

    if (isServerActive && startedConfigHash !== personaHash) {
      abortRef.current?.abort();
      setBusy(true);
      try {
        const res = await invoke<LlamaStatusResponse>("stop_llama_server");
        setServer(res);
        setStartedConfigHash(null);
        setPersonaNotice({
          kind: "restart",
          message: `Switched to "${persona.name}". Server stopped because Group A server flags changed${
            isRouterMode(persona.server_flags) ? "" : " (or model changed)"
          }. Click "Start Server" to launch with this Persona's config.`,
        });
      } catch (err) {
        setServer((prev) => ({
          ...prev,
          status: "error",
          last_error: err instanceof Error ? err.message : String(err),
        }));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (isServerActive) {
      setPersonaNotice({
        kind: "applied",
        message: isRouterMode(persona.server_flags)
          ? `Applied "${persona.name}". Router mode keeps llama-server running; model swaps automatically on the next request.`
          : `Applied "${persona.name}". Server config matches — kept llama-server running and updated system prompt and Group B sampling parameters.`,
      });
    } else {
      setPersonaNotice({
        kind: "applied",
        message: `Loaded "${persona.name}". Click "Start" to launch llama-server.`,
      });
    }
  };

  const handleCreatePersona = async (input: PersonaInput): Promise<Persona> => {
    try {
      const created = await createPersona(input);
      setPersonas((prev) => [created, ...prev]);
      setActivePersonaId(created.id);
      setPersonaError(null);
      return created;
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleUpdatePersona = async (id: string, input: PersonaInput) => {
    try {
      const updated = await updatePersona(id, input);
      setPersonas((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setPersonaError(null);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleDuplicatePersona = async (persona: Persona) => {
    try {
      const copy = await duplicatePersona(persona);
      setPersonas((prev) => [copy, ...prev]);
      setPersonaError(null);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeletePersona = async (id: string) => {
    try {
      await deletePersona(id);
      setPersonas((prev) => prev.filter((p) => p.id !== id));
      if (activePersonaId === id) {
        setActivePersonaId(null);
      }
      setPersonaError(null);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCloneFromCurrent = async () => {
    const modelBase = extractModelName(modelPath).replace(/\.gguf$/i, "");
    const baseName = modelBase
      ? `${modelBase} Persona`
      : `Persona ${personas.length + 1}`;
    const existingNames = new Set(personas.map((p) => p.name));
    let name = baseName;
    let counter = 2;
    while (existingNames.has(name)) {
      name = `${baseName} ${counter++}`;
    }

    await handleCreatePersona({
      name,
      description: "Cloned from current settings",
      model_path: modelPath,
      system_prompt: systemPrompt,
      server_flags: { ...serverFlags },
      sampler_params: { ...samplerParams },
    });
    setPersonaNotice({
      kind: "applied",
      message: `Saved current settings as Persona "${name}".`,
    });
  };

  // Chat handlers
  const handleNewSession = async () => {
    try {
      const created = await createSession({
        title: "New Chat",
        persona_id: activePersonaId,
        model_path: modelPath,
      });
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setMessages([]);
      setChatError(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    try {
      await deleteSession(sessionId);
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sessionId);
        if (activeSessionId === sessionId) {
          setActiveSessionId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStopGeneration = () => {
    abortRef.current?.abort();
  };

  // Skills handlers
  const handleCreateSkill = async (input: SkillInput): Promise<Skill> => {
    try {
      const created = await createSkill(input);
      setSkills((prev) => [created, ...prev]);
      setSkillError(null);
      return created;
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleUpdateSkill = async (id: string, input: SkillInput) => {
    try {
      const updated = await updateSkill(id, input);
      setSkills((prev) => prev.map((s) => (s.id === id ? updated : s)));
      setSkillError(null);
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleDeleteSkill = async (id: string) => {
    try {
      await deleteSkill(id);
      setSkills((prev) => prev.filter((s) => s.id !== id));
      setSkillError(null);
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleSkillEnabled = async (skill: Skill) => {
    await handleUpdateSkill(skill.id, {
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      trigger_mode: skill.trigger_mode,
      enabled: !skill.enabled,
    });
  };

  // Direct Custom HTTP Tools handlers
  const handleCreateCustomTool = async (
    input: CustomToolInput,
  ): Promise<CustomTool> => {
    try {
      const created = await createCustomTool(input);
      setCustomTools((prev) => [created, ...prev]);
      setSkillError(null);
      return created;
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleToggleCustomTool = async (tool: CustomTool) => {
    try {
      const updated = await updateCustomTool(tool.id, {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        http_method: tool.http_method,
        url_template: tool.url_template,
        headers: tool.headers,
        enabled: !tool.enabled,
      });
      setCustomTools((prev) =>
        prev.map((t) => (t.id === tool.id ? updated : t)),
      );
      setSkillError(null);
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteCustomTool = async (id: string) => {
    try {
      await deleteCustomTool(id);
      setCustomTools((prev) => prev.filter((t) => t.id !== id));
      setSkillError(null);
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err));
    }
  };

  // MCP handlers
  const handleCreateMcpServer = async (
    input: McpServerInput,
  ): Promise<McpServer> => {
    try {
      const created = await createMcpServer(input);
      setMcpServers((prev) => [created, ...prev]);
      setMcpError(null);
      return created;
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleUpdateMcpServer = async (id: string, input: McpServerInput) => {
    try {
      const updated = await updateMcpServer(id, input);
      setMcpServers((prev) => prev.map((s) => (s.id === id ? updated : s)));
      setMcpError(null);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const handleDeleteMcpServer = async (id: string) => {
    try {
      if (connectedMcpIds.has(id)) {
        await invoke("mcp_disconnect", { id }).catch(() => {});
        setConnectedMcpIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
      await deleteMcpServer(id);
      setMcpServers((prev) => prev.filter((s) => s.id !== id));
      setMcpToolsByServer((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setMcpError(null);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConnectMcpServer = async (serverConfig: McpServer) => {
    const res = await invoke<McpConnectResult>("mcp_connect", {
      config: {
        id: serverConfig.id,
        name: serverConfig.name,
        transport: serverConfig.transport,
        command: serverConfig.command,
        args: serverConfig.args,
        env: serverConfig.env,
        url: serverConfig.url,
        headers: serverConfig.headers,
      },
    });
    setConnectedMcpIds((prev) => new Set(prev).add(serverConfig.id));
    setMcpToolsByServer((prev) => ({
      ...prev,
      [serverConfig.id]: res.tools,
    }));
    setMcpError(null);
  };

  const handleDisconnectMcpServer = async (id: string) => {
    await invoke("mcp_disconnect", { id });
    setConnectedMcpIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleToggleToolAutoApprove = async (
    srv: McpServer,
    toolName: string,
  ) => {
    const exists = srv.auto_approve.includes(toolName);
    const nextApprove = exists
      ? srv.auto_approve.filter((t) => t !== toolName)
      : [...srv.auto_approve, toolName];
    await handleUpdateMcpServer(srv.id, {
      name: srv.name,
      transport: srv.transport,
      command: srv.command,
      args: srv.args,
      env: srv.env,
      url: srv.url,
      headers: srv.headers,
      enabled: srv.enabled,
      auto_approve: nextApprove,
    });
  };

  const runCompletionRound = async (
    sessionId: string,
    apiMessages: ApiChatMessage[],
  ) => {
    if (!activeModelId) return;
    const mcpApiTools: ApiToolDef[] = availableMcpTools
      .filter((t) => !disabledMcpToolNames.includes(t.namespaced_name))
      .map((t) => ({
        type: "function",
        function: {
          name: t.namespaced_name,
          description: t.description,
          parameters: t.input_schema,
        },
      }));
    const builtinApiTools: ApiToolDef[] = BUILTIN_TOOLS.filter((t) =>
      enabledBuiltinToolIds.includes(t.id),
    ).map((t) => ({
      type: "function",
      function: t.function,
    }));
    const customApiTools: ApiToolDef[] = customTools
      .filter((t) => t.enabled)
      .map((t) => ({
        type: "function",
        function: {
          name: t.namespaced_name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    const agentApiTools: ApiToolDef[] =
      agentModeEnabled && agentRootPath.trim().length > 0
        ? AGENT_TOOLS.map((t) => ({
            type: "function",
            function: t.function,
          }))
        : [];
    const combinedTools = [
      ...agentApiTools,
      ...customApiTools,
      ...builtinApiTools,
      ...mcpApiTools,
    ];
    const tools: ApiToolDef[] | undefined =
      combinedTools.length > 0 ? combinedTools : undefined;

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    setStreamingText("");

    const startedAt = performance.now();
    let accumulated = "";

    try {
      const result = await streamChatCompletion({
        port: server.port ?? DEFAULT_PORT,
        model: activeModelId,
        messages: apiMessages,
        samplerParams,
        reasoningBudget,
        tools,
        signal: controller.signal,
        onToken: (token) => {
          accumulated += token;
          setStreamingText(accumulated);
        },
      });

      if (result.content.trim().length > 0) {
        const assistantMsg = await createMessage({
          session_id: sessionId,
          role: "assistant",
          content: result.content,
          metrics: result.metrics,
        });
        setMessages((prev) => [...prev, assistantMsg]);
      }

      if (result.toolCalls.length > 0) {
        const assistantToolTurn: ApiChatMessage = {
          role: "assistant",
          content: result.content,
          tool_calls: result.toolCalls,
        };
        const nextHistory = [...apiMessages, assistantToolTurn];
        const autoResults: ApiChatMessage[] = [];
        let hasPending = false;

        for (const tc of result.toolCalls) {
          const cardId = tc.id;

          if (isBuiltinToolName(tc.function.name)) {
            const t0 = performance.now();
            try {
              const outputStr = executeBuiltinTool(
                tc.function.name,
                tc.function.arguments || "{}",
              );
              const durationMs = Math.round(performance.now() - t0);
              setToolCards((prev) => [
                ...prev,
                {
                  id: cardId,
                  namespacedName: tc.function.name,
                  serverName: "Built-in",
                  argumentsJson: tc.function.arguments || "{}",
                  status: "done",
                  output: outputStr,
                  durationMs,
                },
              ]);
              autoResults.push({
                role: "tool",
                tool_call_id: tc.id,
                name: tc.function.name,
                content: outputStr,
              });
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              setToolCards((prev) => [
                ...prev,
                {
                  id: cardId,
                  namespacedName: tc.function.name,
                  serverName: "Built-in",
                  argumentsJson: tc.function.arguments || "{}",
                  status: "error",
                  output: errMsg,
                  durationMs: Math.round(performance.now() - t0),
                },
              ]);
              autoResults.push({
                role: "tool",
                tool_call_id: tc.id,
                name: tc.function.name,
                content: JSON.stringify({ error: errMsg }),
              });
            }
            continue;
          }

          if (isAgentToolName(tc.function.name)) {
            const root = agentRootPath.trim();
            if (!agentToolRequiresApproval(tc.function.name)) {
              const t0 = performance.now();
              try {
                const outputStr = await executeAgentTool(
                  root,
                  tc.function.name,
                  tc.function.arguments || "{}",
                );
                const durationMs = Math.round(performance.now() - t0);
                setToolCards((prev) => [
                  ...prev,
                  {
                    id: cardId,
                    namespacedName: tc.function.name,
                    serverName: "Agent (Read)",
                    argumentsJson: tc.function.arguments || "{}",
                    status: "done",
                    output: outputStr,
                    durationMs,
                  },
                ]);
                autoResults.push({
                  role: "tool",
                  tool_call_id: tc.id,
                  name: tc.function.name,
                  content: outputStr,
                });
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                setToolCards((prev) => [
                  ...prev,
                  {
                    id: cardId,
                    namespacedName: tc.function.name,
                    serverName: "Agent (Read)",
                    argumentsJson: tc.function.arguments || "{}",
                    status: "error",
                    output: errMsg,
                    durationMs: Math.round(performance.now() - t0),
                  },
                ]);
                autoResults.push({
                  role: "tool",
                  tool_call_id: tc.id,
                  name: tc.function.name,
                  content: JSON.stringify({ error: errMsg }),
                });
              }
            } else {
              hasPending = true;
              pendingToolsRef.current[cardId] = {
                sessionId,
                apiMessages: nextHistory,
                toolCall: tc,
                kind: "agent",
                toolInfo: null,
                server: null,
                customTool: null,
                agentRoot: root,
              };
              setToolCards((prev) => [
                ...prev,
                {
                  id: cardId,
                  namespacedName: tc.function.name,
                  serverName: "Agent (Write — Approval Required)",
                  argumentsJson: tc.function.arguments || "{}",
                  status: "pending",
                },
              ]);
            }
            continue;
          }

          if (tc.function.name.startsWith("custom__")) {
            const matchedCustom =
              customTools.find((t) => t.namespaced_name === tc.function.name) ??
              null;
            hasPending = true;
            pendingToolsRef.current[cardId] = {
              sessionId,
              apiMessages: nextHistory,
              toolCall: tc,
              kind: "custom",
              toolInfo: null,
              server: null,
              customTool: matchedCustom,
              agentRoot: null,
            };
            setToolCards((prev) => [
              ...prev,
              {
                id: cardId,
                namespacedName: tc.function.name,
                serverName: matchedCustom
                  ? `Custom HTTP (${matchedCustom.http_method})`
                  : "Custom HTTP",
                argumentsJson: tc.function.arguments || "{}",
                status: "pending",
              },
            ]);
            continue;
          }

          const toolInfo =
            availableMcpTools.find(
              (t) => t.namespaced_name === tc.function.name,
            ) ?? null;
          const owningServer = toolInfo
            ? mcpServers.find((s) => s.id === toolInfo.server_id) ?? null
            : null;
          const isAutoApproved = Boolean(
            toolInfo &&
              owningServer &&
              owningServer.auto_approve.includes(toolInfo.name),
          );
          if (isAutoApproved && toolInfo && owningServer) {
            setToolCards((prev) => [
              ...prev,
              {
                id: cardId,
                namespacedName: tc.function.name,
                serverName: owningServer.name,
                argumentsJson: tc.function.arguments || "{}",
                status: "running",
              },
            ]);
            const t0 = performance.now();
            try {
              const out = await invoke<unknown>("mcp_call_tool", {
                id: owningServer.id,
                tool_name: toolInfo.name,
                arguments_json: tc.function.arguments || "{}",
              });
              const outputStr =
                typeof out === "string" ? out : JSON.stringify(out, null, 2);
              const durationMs = Math.round(performance.now() - t0);
              setToolCards((prev) =>
                prev.map((c) =>
                  c.id === cardId
                    ? { ...c, status: "done", output: outputStr, durationMs }
                    : c,
                ),
              );
              autoResults.push({
                role: "tool",
                tool_call_id: tc.id,
                name: tc.function.name,
                content: outputStr,
              });
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              setToolCards((prev) =>
                prev.map((c) =>
                  c.id === cardId
                    ? {
                        ...c,
                        status: "error",
                        output: errMsg,
                        durationMs: Math.round(performance.now() - t0),
                      }
                    : c,
                ),
              );
              autoResults.push({
                role: "tool",
                tool_call_id: tc.id,
                name: tc.function.name,
                content: JSON.stringify({ error: errMsg }),
              });
            }
          } else {
            hasPending = true;
            pendingToolsRef.current[cardId] = {
              sessionId,
              apiMessages: nextHistory,
              toolCall: tc,
              kind: "mcp",
              toolInfo,
              server: owningServer,
              customTool: null,
              agentRoot: null,
            };
            setToolCards((prev) => [
              ...prev,
              {
                id: cardId,
                namespacedName: tc.function.name,
                serverName: owningServer?.name ?? "Unknown MCP",
                argumentsJson: tc.function.arguments || "{}",
                status: "pending",
              },
            ]);
          }
        }

        if (!hasPending && autoResults.length > 0) {
          abortRef.current = null;
          setIsStreaming(false);
          setStreamingText(null);
          await runCompletionRound(sessionId, [...nextHistory, ...autoResults]);
          return;
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        if (accumulated.trim().length > 0) {
          const partialMsg = await createMessage({
            session_id: sessionId,
            role: "assistant",
            content: accumulated,
            metrics: { total_ms: Math.round(performance.now() - startedAt) },
          });
          setMessages((prev) => [...prev, partialMsg]);
        }
      } else {
        setChatError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setStreamingText(null);
    }
  };

  const handleApproveToolCall = async (cardId: string) => {
    const pending = pendingToolsRef.current[cardId];
    if (!pending) return;
    delete pendingToolsRef.current[cardId];

    setToolCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, status: "running" } : c)),
    );

    const t0 = performance.now();
    let contentStr = "";
    try {
      if (pending.kind === "agent") {
        if (!pending.agentRoot) {
          throw new Error("No Agent folder attached.");
        }
        contentStr = await executeAgentTool(
          pending.agentRoot,
          pending.toolCall.function.name,
          pending.toolCall.function.arguments || "{}",
        );
      } else if (pending.kind === "custom") {
        if (!pending.customTool) {
          throw new Error(
            `Custom tool '${pending.toolCall.function.name}' not found.`,
          );
        }
        let argsObj: Record<string, unknown> = {};
        if ((pending.toolCall.function.arguments || "").trim()) {
          argsObj = JSON.parse(pending.toolCall.function.arguments) as Record<
            string,
            unknown
          >;
        }
        const resolvedUrl = interpolateUrlTemplate(
          pending.customTool.url_template,
          argsObj,
        );
        const out = await invoke<string>("execute_http_tool", {
          method: pending.customTool.http_method,
          url: resolvedUrl,
          headers: pending.customTool.headers,
          body:
            pending.customTool.http_method === "GET"
              ? null
              : JSON.stringify(argsObj),
        });
        contentStr = out;
      } else {
        if (!pending.toolInfo || !pending.server) {
          throw new Error(
            `Tool '${pending.toolCall.function.name}' is not connected.`,
          );
        }
        const out = await invoke<unknown>("mcp_call_tool", {
          id: pending.server.id,
          tool_name: pending.toolInfo.name,
          arguments_json: pending.toolCall.function.arguments || "{}",
        });
        contentStr =
          typeof out === "string" ? out : JSON.stringify(out, null, 2);
      }
      const durationMs = Math.round(performance.now() - t0);
      setToolCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? { ...c, status: "done", output: contentStr, durationMs }
            : c,
        ),
      );
    } catch (err) {
      contentStr = JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      });
      setToolCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? {
                ...c,
                status: "error",
                output: err instanceof Error ? err.message : String(err),
                durationMs: Math.round(performance.now() - t0),
              }
            : c,
        ),
      );
    }

    await runCompletionRound(pending.sessionId, [
      ...pending.apiMessages,
      {
        role: "tool",
        tool_call_id: pending.toolCall.id,
        name: pending.toolCall.function.name,
        content: contentStr,
      },
    ]);
  };

  const handleRejectToolCall = async (cardId: string) => {
    const pending = pendingToolsRef.current[cardId];
    if (!pending) return;
    delete pendingToolsRef.current[cardId];

    setToolCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? {
              ...c,
              status: "rejected",
              output: "Tool execution rejected by user.",
            }
          : c,
      ),
    );

    await runCompletionRound(pending.sessionId, [
      ...pending.apiMessages,
      {
        role: "tool",
        tool_call_id: pending.toolCall.id,
        name: pending.toolCall.function.name,
        content: JSON.stringify({
          status: "rejected",
          reason: "User rejected tool execution.",
        }),
      },
    ]);
  };

  const handleSendMessage = async (text: string) => {
    if (
      server.status !== "running" ||
      isConfigDirty ||
      isStreaming ||
      !activeModelId
    ) {
      return;
    }
    setChatError(null);

    let sessionId = activeSessionId;
    let history = messages;

    try {
      if (!sessionId) {
        const title = text.slice(0, 48) + (text.length > 48 ? "…" : "");
        const created = await createSession({
          title,
          persona_id: activePersonaId,
          model_path: modelPath,
        });
        setSessions((prev) => [created, ...prev]);
        sessionId = created.id;
        setActiveSessionId(created.id);
        history = [];
      } else if (history.length === 0) {
        const title = text.slice(0, 48) + (text.length > 48 ? "…" : "");
        await updateSessionMeta(sessionId, {
          title,
          persona_id: activePersonaId,
          model_path: modelPath,
        });
        setSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, title } : s)),
        );
      }

      const lastMsg = history[history.length - 1];
      const isDuplicateRetry =
        lastMsg?.role === "user" && lastMsg.content.trim() === text.trim();

      let updatedHistory = history;
      if (!isDuplicateRetry) {
        const userMsg = await createMessage({
          session_id: sessionId,
          role: "user",
          content: text,
        });
        updatedHistory = [...history, userMsg];
        setMessages(updatedHistory);
      }

      const baseSystemPrompt = activePersona?.system_prompt ?? systemPrompt;
      const attachedSkills = skills.filter(
        (s) => attachedSkillIds.includes(s.id) && s.instructions.trim().length > 0,
      );
      const effectiveSkills = [
        ...activeAlwaysSkills,
        ...attachedSkills.filter(
          (a) => !activeAlwaysSkills.some((b) => b.id === a.id),
        ),
      ];
      const effectiveSystemPrompt =
        effectiveSkills.length > 0
          ? `${baseSystemPrompt}${buildSkillsSystemAppendix(effectiveSkills)}`
          : baseSystemPrompt;
      const apiMessages = normalizeMessagesForChat(
        effectiveSystemPrompt,
        updatedHistory,
      );

      // Clear previous turn's finished tool cards so they never linger on unrelated messages
      setToolCards([]);
      setAttachedSkillIds([]);

      await runCompletionRound(sessionId, apiMessages);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
      setIsStreaming(false);
      setStreamingText(null);
    }
  };

  const handleEditMessage = async (msg: ChatMessage, newContent: string) => {
    if (
      server.status !== "running" ||
      isConfigDirty ||
      !activeModelId ||
      !activeSessionId
    ) {
      return;
    }
    abortRef.current?.abort();
    setChatError(null);
    setToolCards([]);

    try {
      await updateMessageContent(msg.id, newContent);
      await deleteMessagesAfter(activeSessionId, msg.created_at);

      const idx = messages.findIndex((m) => m.id === msg.id);
      const truncated =
        idx >= 0
          ? [
              ...messages.slice(0, idx),
              { ...messages[idx], content: newContent },
            ]
          : [{ ...msg, content: newContent }];
      setMessages(truncated);

      const baseSystemPrompt = activePersona?.system_prompt ?? systemPrompt;
      const effectiveSystemPrompt =
        activeAlwaysSkills.length > 0
          ? `${baseSystemPrompt}${buildSkillsSystemAppendix(activeAlwaysSkills)}`
          : baseSystemPrompt;
      const apiMessages = normalizeMessagesForChat(
        effectiveSystemPrompt,
        truncated,
      );

      await runCompletionRound(activeSessionId, apiMessages);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
      setIsStreaming(false);
      setStreamingText(null);
    }
  };

  const statusBadgeClass =
    server.status === "running"
      ? "bg-emerald-500/12 text-emerald-300 border border-emerald-400/20"
      : server.status === "starting"
        ? "bg-amber-500/12 text-amber-300 border border-amber-400/20"
        : server.status === "error"
          ? "bg-rose-500/12 text-rose-300 border border-rose-400/20"
          : "bg-white/[0.06] text-zinc-300 border border-white/10";

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#101318] text-[#e6e9ef]">
      <header className="shrink-0 border-b border-white/[0.07] bg-[#161a22] px-4 py-2.5 flex items-center justify-between gap-3 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-7 w-7 rounded-xl bg-[#00513b] border border-[#7fdcb4]/30 flex items-center justify-center shrink-0">
            <span className="h-2.5 w-2.5 rounded-full bg-[#7fdcb4]" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight text-zinc-50 shrink-0">
            llama-forge
          </h1>
          <span className="hidden sm:inline-block h-3.5 w-px bg-white/10 shrink-0" />
          <p className="hidden sm:block text-[11px] font-mono text-zinc-400 truncate">
            {dbStatus.state === "checking"
              ? "db checking..."
              : dbStatus.state === "error"
                ? `db error`
                : dbStatus.missing.length === 0
                  ? `sqlite ready`
                  : `missing: ${dbStatus.missing.join(", ")}`}
            {routerMode ? " · router" : ""}
          </p>
        </div>

        <nav className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#101318] p-1 shrink-0">
          {(["chat", "personas", "skills", "mcp", "settings"] as Tab[]).map(
            (tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`rounded-full px-3.5 py-1 text-xs font-medium capitalize cursor-pointer transition-all active:scale-[0.97] whitespace-nowrap ${
                  activeTab === tab
                    ? "bg-[#263442] text-[#9bf8cf] shadow-sm"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
                }`}
              >
                {tab === "settings"
                  ? "Settings & Server"
                  : tab === "mcp"
                    ? "MCP"
                    : tab === "skills"
                      ? "Skills & Tools"
                      : tab}
              </button>
            ),
          )}
        </nav>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium capitalize shrink-0 ${statusBadgeClass}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              server.status === "running"
                ? "bg-emerald-400"
                : server.status === "starting"
                  ? "bg-amber-400 animate-pulse"
                  : server.status === "error"
                    ? "bg-rose-400"
                    : "bg-zinc-400"
            }`}
          />
          {server.status}
          {server.pid ? ` · Pid ${server.pid}` : ""}
        </span>
      </header>

      {(isConfigDirty || personaNotice) && (
        <div className="shrink-0 px-4 pt-2.5 space-y-2 bg-[#111418]">
          {isConfigDirty && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-amber-200 animate-msg-in"
            >
              <p className="text-xs font-medium">
                Server parameters changed — stop and restart server to apply
              </p>
              <button
                type="button"
                onClick={() => void handleStop()}
                className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-amber-400 cursor-pointer transition-colors"
              >
                Stop Server
              </button>
            </div>
          )}

          {personaNotice && (
            <div
              role={personaNotice.kind === "restart" ? "alert" : "status"}
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs animate-msg-in ${
                personaNotice.kind === "restart"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              <p className="font-medium">{personaNotice.message}</p>
              <div className="flex items-center gap-2 shrink-0">
                {personaNotice.kind === "restart" && (
                  <button
                    type="button"
                    onClick={() => void handleStart()}
                    disabled={busy || (!routerMode && !modelPath.trim())}
                    className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    Start Server
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPersonaNotice(null)}
                  className="text-xs opacity-75 hover:opacity-100 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "chat" && (
        <ChatWorkspace
          sessions={sessions}
          activeSessionId={activeSessionId}
          messages={messages}
          toolCards={toolCards}
          streamingText={streamingText}
          isStreaming={isStreaming}
          chatError={chatError}
          personas={personas}
          activePersonaId={activePersonaId}
          systemPrompt={activePersona?.system_prompt ?? systemPrompt}
          ctxSize={Number(serverFlags.ctx_size ?? 4096)}
          models={models}
          activeModelId={activeModelId}
          reasoningBudget={reasoningBudget}
          enabledBuiltinToolIds={enabledBuiltinToolIds}
          customTools={customTools}
          mcpTools={availableMcpTools}
          disabledMcpToolNames={disabledMcpToolNames}
          agentModeEnabled={agentModeEnabled}
          agentRootPath={agentRootPath}
          skills={skills}
          attachedSkillIds={attachedSkillIds}
          serverStatus={server.status}
          serverPort={server.port ?? DEFAULT_PORT}
          serverBusy={busy}
          isConfigDirty={isConfigDirty}
          onSelectSession={(id) => {
            setActiveSessionId(id);
            setToolCards([]);
          }}
          onNewSession={() => {
            setToolCards([]);
            setAttachedSkillIds([]);
            void handleNewSession();
          }}
          onDeleteSession={(id) => void handleDeleteSession(id)}
          onSelectPersona={(persona) => void handleActivatePersona(persona)}
          onSelectModel={(modelId) => {
            setActiveModelId(modelId);
            setActivePersonaId(null);
          }}
          onRefreshModels={() => void refreshModels()}
          onLoadModel={handleLoadModel}
          onUnloadModel={handleUnloadModel}
          onReasoningBudgetChange={setReasoningBudget}
          onToggleBuiltinTool={(toolId) =>
            setEnabledBuiltinToolIds((prev) =>
              prev.includes(toolId)
                ? prev.filter((id) => id !== toolId)
                : [...prev, toolId],
            )
          }
          onToggleCustomTool={(tool) => void handleToggleCustomTool(tool)}
          onToggleMcpTool={(name) =>
            setDisabledMcpToolNames((prev) =>
              prev.includes(name)
                ? prev.filter((n) => n !== name)
                : [...prev, name],
            )
          }
          onToggleAgentMode={() => setAgentModeEnabled((v) => !v)}
          onSetAgentRootPath={setAgentRootPath}
          onDisableAllTools={() => {
            setEnabledBuiltinToolIds([]);
            setAgentModeEnabled(false);
            setDisabledMcpToolNames(
              availableMcpTools.map((t) => t.namespaced_name),
            );
          }}
          onToggleSkill={(skill) => void handleToggleSkillEnabled(skill)}
          onAttachSkill={(skillId) =>
            setAttachedSkillIds((prev) =>
              prev.includes(skillId) ? prev : [...prev, skillId],
            )
          }
          onDetachSkill={(skillId) =>
            setAttachedSkillIds((prev) => prev.filter((id) => id !== skillId))
          }
          onDismissToolCard={(cardId) =>
            setToolCards((prev) => prev.filter((c) => c.id !== cardId))
          }
          onApproveToolCall={(id) => void handleApproveToolCall(id)}
          onRejectToolCall={(id) => void handleRejectToolCall(id)}
          onEditMessage={(msg, content) => void handleEditMessage(msg, content)}
          onStartServer={() => void handleStart()}
          onStopServer={() => void handleStop()}
          onSendMessage={(text) => void handleSendMessage(text)}
          onStopGeneration={handleStopGeneration}
        />
      )}

      {activeTab === "skills" && (
        <SkillsManager
          skills={skills}
          customTools={customTools}
          enabledBuiltinToolIds={enabledBuiltinToolIds}
          error={skillError}
          onCreate={handleCreateSkill}
          onUpdate={handleUpdateSkill}
          onDelete={handleDeleteSkill}
          onToggleSkillEnabled={handleToggleSkillEnabled}
          onToggleBuiltinTool={(toolId) =>
            setEnabledBuiltinToolIds((prev) =>
              prev.includes(toolId)
                ? prev.filter((id) => id !== toolId)
                : [...prev, toolId],
            )
          }
          onCreateCustomTool={handleCreateCustomTool}
          onToggleCustomTool={handleToggleCustomTool}
          onDeleteCustomTool={handleDeleteCustomTool}
        />
      )}

      {activeTab === "mcp" && (
        <McpManager
          servers={mcpServers}
          toolsByServer={mcpToolsByServer}
          connectedIds={connectedMcpIds}
          error={mcpError}
          onCreate={handleCreateMcpServer}
          onUpdate={handleUpdateMcpServer}
          onDelete={handleDeleteMcpServer}
          onConnect={handleConnectMcpServer}
          onDisconnect={handleDisconnectMcpServer}
          onToggleAutoApprove={handleToggleToolAutoApprove}
        />
      )}

      {activeTab === "personas" && (
        <PersonaManager
          personas={personas}
          activePersonaId={activePersonaId}
          models={models}
          serverRunning={isServerActive}
          runningConfigHash={startedConfigHash}
          runningServerFlags={runningServerFlags}
          currentModelPath={modelPath}
          currentSystemPrompt={systemPrompt}
          currentServerFlags={serverFlags}
          currentSamplerParams={samplerParams}
          error={personaError}
          onActivate={(persona) => void handleActivatePersona(persona)}
          onCreate={handleCreatePersona}
          onUpdate={handleUpdatePersona}
          onDuplicate={handleDuplicatePersona}
          onDelete={handleDeletePersona}
          onCloneFromCurrent={handleCloneFromCurrent}
        />
      )}

      {activeTab === "settings" && (
        <SettingsPanel
          binaryPath={binaryPath}
          modelPath={modelPath}
          serverPort={server.port ?? DEFAULT_PORT}
          serverStatus={server.status}
          serverPid={server.pid}
          serverError={server.last_error}
          serverBusy={busy}
          serverFlags={serverFlags}
          samplerParams={samplerParams}
          isDirty={isConfigDirty}
          logs={logs}
          onBinaryPathChange={setBinaryPath}
          onModelPathChange={setModelPath}
          onServerFlagChange={handleServerFlagChange}
          onSamplerParamChange={handleSamplerParamChange}
          onStartServer={() => void handleStart()}
          onStopServer={() => void handleStop()}
          onRestartServer={() => void handleRestart()}
          onClearLogs={() => setLogs([])}
        />
      )}
    </div>
  );
}

export default App;
