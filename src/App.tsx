import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  UsersRound,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Database from "@tauri-apps/plugin-sql";
import {
  buildServerArgs,
  computeServerConfigHash,
  extractModelName,
  isRouterMode,
  ParamValue,
  ParamValues,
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
  AgentChange,
  applyAgentChange,
  clearAgentChanges,
  hasPreview,
  isStaleError,
  listAgentChanges,
  previewAgentChange,
  undoAgentChange,
} from "./lib/agentChanges";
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
import { callMcpTool } from "./lib/mcpTools";
import {
  cancelToolBatch,
  createToolBatch,
  recordToolResult,
  ToolBatch,
} from "./lib/toolBatch";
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
import { ModelFile, pickTuned } from "./lib/tuner";
import { useTuner } from "./lib/useTuner";
import { loadSettings, parseSettings, saveSettings } from "./lib/settings";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { Command, CommandPalette } from "./components/CommandPalette";
import { LlamaStatus, LogEntry, ServerBar } from "./components/ServerBar";
import { ToolExecutionCard } from "./components/ToolCard";
import { shortModelName } from "./components/ModelPicker";
import { SetupScreen } from "./components/SetupScreen";
import { Button, Notice } from "./components/ui";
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

type LlamaStatusResponse = {
  status: LlamaStatus;
  pid: number | null;
  active_config_hash: string | null;
  port: number | null;
  last_error: string | null;
};

type PersonaNotice = {
  kind: "restart" | "applied";
  message: string;
};

type Tab = "chat" | "personas" | "skills" | "mcp" | "settings";

const TABS = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "personas", label: "Personas", icon: UsersRound },
  { id: "skills", label: "Skills", icon: Sparkles },
  { id: "mcp", label: "MCP", icon: Blocks },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

type RuntimeDefaults = {
  os: string;
  binary_path: string;
  models_dir: string;
  device: string;
};

type PendingToolRun = {
  batch: ToolBatch;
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
  const [{ settings: saved, firstRun }] = useState(loadSettings);
  const [binaryPath, setBinaryPath] = useState(saved.binaryPath);
  const [modelPath, setModelPath] = useState(saved.modelPath);
  const [systemPrompt, setSystemPrompt] = useState(saved.systemPrompt);
  const [serverFlags, setServerFlags] = useState<ParamValues>(
    saved.serverFlags,
  );
  const [samplerParams, setSamplerParams] = useState<ParamValues>(
    saved.samplerParams,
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
  const [activePersonaId, setActivePersonaId] = useState<string | null>(
    saved.activePersonaId,
  );
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [personaNotice, setPersonaNotice] = useState<PersonaNotice | null>(null);

  // Chat sessions, models & streaming
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<RouterModel[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(
    saved.activeModelId,
  );
  const [reasoningBudget, setReasoningBudget] =
    useState<ReasoningBudgetPreset>(saved.reasoningBudget);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [thinkingText, setThinkingText] = useState("");
  const [streamSessionId, setStreamSessionId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const visibleSessionRef = useRef<string | null>(null);
  visibleSessionRef.current = activeSessionId;

  // Skills, Custom Tools, Agent Mode & Built-in Tools (built-in tools default OFF)
  const [skills, setSkills] = useState<Skill[]>([]);
  const [customTools, setCustomTools] = useState<CustomTool[]>([]);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [attachedSkillIds, setAttachedSkillIds] = useState<string[]>([]);
  const [enabledBuiltinToolIds, setEnabledBuiltinToolIds] = useState<string[]>(
    saved.enabledBuiltinToolIds,
  );
  const [disabledMcpToolNames, setDisabledMcpToolNames] = useState<string[]>(
    saved.disabledMcpToolNames,
  );
  const [setupDone, setSetupDone] = useState(saved.setupDone);
  const [agentModeEnabled, setAgentModeEnabled] = useState(false);
  const [agentRootPath, setAgentRootPath] = useState(saved.agentRootPath);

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
  const [agentChanges, setAgentChanges] = useState<AgentChange[]>([]);
  const toolBatchRef = useRef<ToolBatch | null>(null);

  // Logs & UI
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const tuner = useTuner();
  const locked = busy || tuner.running;
  const [logOpen, setLogOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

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

  useEffect(() => {
    saveSettings({
      binaryPath,
      modelPath,
      systemPrompt,
      serverFlags,
      samplerParams,
      activePersonaId,
      activeModelId,
      reasoningBudget,
      enabledBuiltinToolIds,
      disabledMcpToolNames,
      agentRootPath,
      setupDone,
    });
  }, [
    binaryPath,
    modelPath,
    systemPrompt,
    serverFlags,
    samplerParams,
    activePersonaId,
    activeModelId,
    reasoningBudget,
    enabledBuiltinToolIds,
    disabledMcpToolNames,
    agentRootPath,
    setupDone,
  ]);

  const refreshAgentChanges = useCallback(async () => {
    try {
      setAgentChanges(
        agentRootPath.trim() ? await listAgentChanges(agentRootPath) : [],
      );
    } catch {
      setAgentChanges([]); // Outside Tauri, or the folder is gone
    }
  }, [agentRootPath]);

  useEffect(() => {
    void refreshAgentChanges();
  }, [refreshAgentChanges]);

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

  /** Windows and macOS use other paths and devices than the built-in defaults. */
  const applySystemDefaults = useCallback(async () => {
    try {
      const defaults = await invoke<RuntimeDefaults>("get_runtime_defaults");
      if (defaults.os !== "windows" && defaults.os !== "macos") return;
      setBinaryPath(defaults.binary_path);
      setServerFlags((prev) => ({
        ...prev,
        models_dir: defaults.models_dir,
        device: defaults.device,
      }));
    } catch {
      // Ignore outside Tauri runtime
    }
  }, []);

  const handleResetSettings = () => {
    const defaults = parseSettings(null);
    setBinaryPath(defaults.binaryPath);
    setModelPath(defaults.modelPath);
    setServerFlags(defaults.serverFlags);
    setSamplerParams(defaults.samplerParams);
    setActivePersonaId(null);
    setSystemPrompt("");
    setPersonaNotice(null);
    void applySystemDefaults();
  };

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
    if (firstRun) void applySystemDefaults(); // later runs keep what was saved

    const unlistenPromise = listen<LogEntry>("llama-log", (event) => {
      setLogs((prev) => [...prev.slice(-499), event.payload]);
    });

    const interval = window.setInterval(() => {
      void refreshStatus();
    }, 2000);

    return () => {
      window.clearInterval(interval);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [checkDatabase, refreshStatus, applySystemDefaults, firstRun]);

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
    if (tuner.running) return; // it would distort the measurement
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

  const handleStartTuning = async (model: ModelFile) => {
    if (isServerActive) await handleStop();
    await tuner.start(binaryPath, model, serverFlags);
  };

  const handleSaveTunedPersona = async (model: ModelFile, flags: ParamValues) => {
    try {
      const names = new Set(personas.map((p) => p.name));
      const base = `${model.id} tuned`;
      let name = base;
      for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
      const created = await createPersona({
        name,
        description: "Tuned for this computer",
        model_path: routerMode ? model.id : model.path,
        system_prompt: "",
        server_flags: { ...serverFlags, ...pickTuned(flags) },
        sampler_params: { ...samplerParams },
      });
      setPersonas((prev) => [created, ...prev]);
      setPersonaError(null);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : String(err));
      throw err;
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
          message: `Switched to "${persona.name}". The server stopped because this persona uses different startup settings. Start it again to continue.`,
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
          ? `Using "${persona.name}". Its model loads with your next message.`
          : `Using "${persona.name}" from your next message on.`,
      });
    } else {
      setPersonaNotice({
        kind: "applied",
        message: `Using "${persona.name}". Start the server to chat.`,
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
      description: "Saved from my setup",
      model_path: modelPath,
      system_prompt: systemPrompt,
      server_flags: { ...serverFlags },
      sampler_params: { ...samplerParams },
    });
    setPersonaNotice({
      kind: "applied",
      message: `Saved your current setup as "${name}".`,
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
    if (activeSessionId === sessionId) discardToolBatch();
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

  /** A reply can finish after you open another chat; it must not appear there. */
  const showMessage = (msg: ChatMessage) => {
    if (msg.session_id === visibleSessionRef.current) {
      setMessages((prev) => [...prev, msg]);
    }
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
    setStreamSessionId(sessionId);
    setStreamingText("");
    setThinkingText("");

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
        onThinking: (token) => setThinkingText((prev) => prev + token),
      });

      if (result.content.trim().length > 0) {
        const assistantMsg = await createMessage({
          session_id: sessionId,
          role: "assistant",
          content: result.content,
          metrics: result.metrics,
        });
        showMessage(assistantMsg);
      }

      if (result.toolCalls.length > 0) {
        const assistantToolTurn: ApiChatMessage = {
          role: "assistant",
          content: result.content,
          tool_calls: result.toolCalls,
        };
        const nextHistory = [...apiMessages, assistantToolTurn];
        const batch = createToolBatch(sessionId, nextHistory, result.toolCalls);
        toolBatchRef.current = batch;
        let continuation: ApiChatMessage[] | null = null;

        for (const tc of result.toolCalls) {
          if (batch.cancelled) break;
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
              continuation = recordToolResult(batch, tc.id, outputStr);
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
              continuation = recordToolResult(
                batch,
                tc.id,
                JSON.stringify({ error: errMsg }),
              );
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
                continuation = recordToolResult(batch, tc.id, outputStr);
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
                continuation = recordToolResult(
                  batch,
                  tc.id,
                  JSON.stringify({ error: errMsg }),
                );
              }
            } else {
              pendingToolsRef.current[cardId] = {
                batch,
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
              void loadPreview(cardId);
            }
            continue;
          }

          if (tc.function.name.startsWith("custom__")) {
            const matchedCustom =
              customTools.find((t) => t.namespaced_name === tc.function.name) ??
              null;
            pendingToolsRef.current[cardId] = {
              batch,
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
              const out = await callMcpTool(
                owningServer.id,
                toolInfo.name,
                tc.function.arguments || "{}",
              );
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
              continuation = recordToolResult(batch, tc.id, outputStr);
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
              continuation = recordToolResult(
                batch,
                tc.id,
                JSON.stringify({ error: errMsg }),
              );
            }
          } else {
            pendingToolsRef.current[cardId] = {
              batch,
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

        // Null while approvals are outstanding; the last one answered continues the chat
        if (continuation && !batch.cancelled) {
          abortRef.current = null;
          setIsStreaming(false);
          setStreamingText(null);
          await runCompletionRound(sessionId, continuation);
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
          showMessage(partialMsg);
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

  const updateCard = (cardId: string, patch: Partial<ToolExecutionCard>) =>
    setToolCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, ...patch } : c)),
    );

  /** Shows on the card what approving would do to the file as it is now. */
  const loadPreview = async (cardId: string) => {
    const pending = pendingToolsRef.current[cardId];
    if (pending?.kind !== "agent") return;
    const { name, arguments: args } = pending.toolCall.function;
    if (!hasPreview(name)) return;
    try {
      const preview = await previewAgentChange(
        pending.agentRoot ?? "",
        name,
        args || "{}",
      );
      if (pendingToolsRef.current[cardId] !== pending) return;
      updateCard(cardId, { preview, previewError: undefined });
    } catch (err) {
      if (pendingToolsRef.current[cardId] !== pending) return;
      updateCard(cardId, {
        preview: undefined,
        previewError: err instanceof Error ? err.message : String(err),
      });
    }
  };

  /** One change can alter what the other waiting ones would do. */
  const refreshAfterChange = () => {
    void refreshAgentChanges();
    for (const id of Object.keys(pendingToolsRef.current)) void loadPreview(id);
  };

  const handleUndoChange = async (changeId: string) => {
    try {
      await undoAgentChange(changeId);
      setToolCards((prev) =>
        prev.map((c) => (c.changeId === changeId ? { ...c, undone: true } : c)),
      );
    } finally {
      refreshAfterChange();
    }
  };

  const handleClearChanges = async () => {
    try {
      await clearAgentChanges(agentRootPath);
      setToolCards((prev) => prev.map((c) => ({ ...c, changeId: null })));
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
    void refreshAgentChanges();
  };

  /** Drops unanswered tool calls so they can't continue a turn the user moved on from. */
  const discardToolBatch = () => {
    if (toolBatchRef.current) cancelToolBatch(toolBatchRef.current);
    toolBatchRef.current = null;
    pendingToolsRef.current = {};
    setToolCards([]);
  };

  const finishToolCall = async (pending: PendingToolRun, content: string) => {
    const continuation = recordToolResult(
      pending.batch,
      pending.toolCall.id,
      content,
    );
    if (continuation) {
      await runCompletionRound(pending.batch.sessionId, continuation);
    }
  };

  const handleApproveToolCall = async (cardId: string) => {
    const pending = pendingToolsRef.current[cardId];
    if (!pending) return;
    delete pendingToolsRef.current[cardId];
    // The version on screen when Approve was clicked; Rust refuses any other
    const reviewed = toolCards.find((c) => c.id === cardId)?.preview ?? null;
    updateCard(cardId, { status: "running", stale: false });

    const t0 = performance.now();
    let contentStr = "";
    let changeId: string | null = null;
    try {
      if (pending.kind === "agent") {
        if (!pending.agentRoot) {
          throw new Error("No Agent folder attached.");
        }
        const applied = await applyAgentChange(
          pending.agentRoot,
          pending.toolCall.function.name,
          pending.toolCall.function.arguments || "{}",
          reviewed,
        );
        contentStr = applied.message;
        changeId = applied.change_id;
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
        const out = await callMcpTool(
          pending.server.id,
          pending.toolInfo.name,
          pending.toolCall.function.arguments || "{}",
        );
        contentStr =
          typeof out === "string" ? out : JSON.stringify(out, null, 2);
      }
      const durationMs = Math.round(performance.now() - t0);
      setToolCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? { ...c, status: "done", output: contentStr, durationMs, changeId }
            : c,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (reviewed && isStaleError(message) && !pending.batch.cancelled) {
        // Ask again with a fresh preview instead of failing the tool
        pendingToolsRef.current[cardId] = pending;
        updateCard(cardId, { status: "pending", stale: true, preview: undefined });
        void loadPreview(cardId);
        return;
      }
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

    if (pending.kind === "agent") refreshAfterChange();
    await finishToolCall(pending, contentStr);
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

    await finishToolCall(
      pending,
      JSON.stringify({
        status: "rejected",
        reason: "User rejected tool execution.",
      }),
    );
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
    // Clear the previous turn's tool cards and drop any still awaiting approval
    discardToolBatch();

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
    discardToolBatch();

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

  const openSession = (id: string) => {
    if (id !== activeSessionId) {
      setActiveSessionId(id);
      setChatError(null);
      discardToolBatch();
    }
    setActiveTab("chat");
  };

  const startNewChat = () => {
    setActiveTab("chat");
    discardToolBatch();
    setAttachedSkillIds([]);
    // An unused chat is already a new chat
    if (activeSessionId && messages.length === 0 && !isStreaming) return;
    void handleNewSession();
  };

  const selectModel = (modelId: string) => {
    setActiveModelId(modelId);
    setActivePersonaId(null);
  };

  const buildCommands = (): Command[] => [
    ...personas.map((p) => ({
      id: `persona-${p.id}`,
      group: "Persona",
      label: p.name,
      hint: p.id === activePersonaId ? "In use" : shortModelName(p.model_path),
      run: () => void handleActivatePersona(p),
    })),
    ...models.map((m) => ({
      id: `model-${m.id}`,
      group: "Model",
      label: shortModelName(m.id),
      hint:
        m.id === activeModelId && !activePersonaId
          ? "In use"
          : m.status === "loaded"
            ? "Loaded"
            : undefined,
      run: () => selectModel(m.id),
    })),
    { id: "new-chat", group: "Action", label: "New chat", hint: "Ctrl N", run: startNewChat },
    isServerActive
      ? { id: "stop", group: "Action", label: "Stop server", run: () => void handleStop() }
      : { id: "start", group: "Action", label: "Start server", run: () => void handleStart() },
    ...(isServerActive
      ? [{ id: "restart", group: "Action", label: "Restart server", run: () => void handleRestart() }]
      : []),
    {
      id: "log",
      group: "Action",
      label: logOpen ? "Hide server log" : "Show server log",
      run: () => setLogOpen(!logOpen),
    },
    ...TABS.map((t, i) => ({
      id: `tab-${t.id}`,
      group: "Go to",
      label: t.label,
      hint: `Ctrl ${i + 1}`,
      run: () => setActiveTab(t.id),
    })),
    ...sessions.map((s) => ({
      id: `chat-${s.id}`,
      group: "Chat",
      label: s.title,
      run: () => openSession(s.id),
    })),
  ];

  // Rebound every render so shortcuts always see current state
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const tab = TABS[Number(e.key) - 1];
      if (e.key === "k") setPaletteOpen((open) => !open);
      else if (e.key === "n") startNewChat();
      else if (tab) setActiveTab(tab.id);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Confirmations clear themselves; anything needing action stays
  useEffect(() => {
    if (personaNotice?.kind !== "applied") return;
    const timer = window.setTimeout(() => setPersonaNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [personaNotice]);

  const dbProblem =
    dbStatus.state === "error"
      ? `Your saved chats and settings could not be opened: ${dbStatus.message}`
      : dbStatus.state === "connected" && dbStatus.missing.length > 0
        ? `The database is missing tables: ${dbStatus.missing.join(", ")}`
        : null;

  return (
    <div className="flex h-screen flex-col overflow-clip">
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Main"
          className="flex w-[4.75rem] shrink-0 flex-col gap-1 border-r border-line bg-panel px-1.5 py-2"
        >
          {TABS.map(({ id, label, icon: Icon }, i) => (
            <button
              key={id}
              type="button"
              aria-current={activeTab === id ? "page" : undefined}
              title={`${label} (Ctrl ${i + 1})`}
              onClick={() => setActiveTab(id)}
              className={`flex h-14 flex-col items-center justify-center gap-1 rounded-md text-xs transition-colors ${
                activeTab === id
                  ? "bg-straw-soft font-semibold text-straw-ink"
                  : "text-dim hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon size={19} aria-hidden />
              {label}
            </button>
          ))}
          <div className="mt-auto flex justify-center">
            <button
              type="button"
              title="Switch model, persona or chat (Ctrl K)"
              onClick={() => setPaletteOpen(true)}
              className="flex h-14 w-full flex-col items-center justify-center gap-1 rounded-md text-xs text-dim transition-colors hover:bg-raised hover:text-ink"
            >
              <Search size={19} aria-hidden />
              Switch
            </button>
          </div>
        </nav>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {(dbProblem || personaNotice) && (
            <div className="shrink-0 space-y-2 border-b border-line p-2">
              {dbProblem && (
                <Notice
                  tone="bad"
                  action={<Button onClick={() => void checkDatabase()}>Try again</Button>}
                >
                  {dbProblem}
                </Notice>
              )}
              {personaNotice && (
                <Notice
                  tone={personaNotice.kind === "restart" ? "warn" : "info"}
                  action={
                    <div className="flex gap-2">
                      {personaNotice.kind === "restart" && (
                        <Button
                          variant="primary"
                          disabled={locked || (!routerMode && !modelPath.trim())}
                          onClick={() => void handleStart()}
                        >
                          Start server
                        </Button>
                      )}
                      <Button variant="ghost" onClick={() => setPersonaNotice(null)}>
                        Dismiss
                      </Button>
                    </div>
                  }
                >
                  {personaNotice.message}
                </Notice>
              )}
            </div>
          )}

        {activeTab === "chat" && !setupDone && (
          <SetupScreen
            binaryPath={binaryPath}
            modelsDir={String(serverFlags.models_dir ?? "")}
            serverRunning={isServerActive}
            busy={locked}
            onBinaryPathChange={setBinaryPath}
            onModelsDirChange={(v) => handleServerFlagChange("models_dir", v)}
            onFinish={() => {
              setSetupDone(true);
              if (isServerActive) void handleRestart();
              else void handleStart();
            }}
            onSkip={() => setSetupDone(true)}
          />
        )}

        {activeTab === "chat" && setupDone && (
          <ChatWorkspace
            sessions={sessions}
            activeSessionId={activeSessionId}
            messages={messages}
            toolCards={toolCards}
            streamingText={streamSessionId === activeSessionId ? streamingText : null}
            thinkingText={thinkingText}
            isStreaming={isStreaming}
            draft={chatDraft}
            onDraftChange={setChatDraft}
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
            agentChanges={agentChanges}
            onUndoChange={handleUndoChange}
            onClearChanges={() => void handleClearChanges()}
            skills={skills}
            attachedSkillIds={attachedSkillIds}
            serverStatus={server.status}
            serverBusy={locked}
            isConfigDirty={isConfigDirty}
            onSelectSession={openSession}
            onNewSession={startNewChat}
            onManageSkills={() => setActiveTab("skills")}
            onOpenSettings={() => setActiveTab("settings")}
            onDismissError={() => setChatError(null)}
            onDeleteSession={(id) => void handleDeleteSession(id)}
            onSelectPersona={(persona) => void handleActivatePersona(persona)}
            onSelectModel={selectModel}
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
              for (const tool of customTools) {
                if (tool.enabled) void handleToggleCustomTool(tool);
              }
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
            serverFlags={serverFlags}
            samplerParams={samplerParams}
            onBinaryPathChange={setBinaryPath}
            onModelPathChange={setModelPath}
            onServerFlagChange={handleServerFlagChange}
            onSamplerParamChange={handleSamplerParamChange}
            onReset={handleResetSettings}
            tuning={{
              tuner,
              activeModelId,
              serverRunning: isServerActive,
              busy,
              onStart: (model) => void handleStartTuning(model),
              onApply: (flags) =>
                setServerFlags((prev) => ({ ...prev, ...pickTuned(flags) })),
              onSavePersona: handleSaveTunedPersona,
            }}
            onOpenSetup={() => {
              setSetupDone(false);
              setActiveTab("chat");
            }}
          />
        )}
        </main>
      </div>

      <ServerBar
        status={server.status}
        pid={server.pid}
        port={server.port ?? DEFAULT_PORT}
        error={server.last_error}
        busy={locked}
        isDirty={isConfigDirty}
        logs={logs}
        logOpen={logOpen}
        onToggleLog={() => setLogOpen((open) => !open)}
        onStart={() => void handleStart()}
        onStop={() => void handleStop()}
        onRestart={() => void handleRestart()}
        onClearLogs={() => setLogs([])}
      />

      {paletteOpen && (
        <CommandPalette commands={buildCommands()} onClose={() => setPaletteOpen(false)} />
      )}
    </div>
  );
}

export default App;
