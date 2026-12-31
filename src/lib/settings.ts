import {
  DEFAULT_BINARY_PATH,
  getDefaultParams,
  LlamaParamDef,
  ParamValues,
  SAMPLING_PARAMS,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { REASONING_BUDGET_OPTIONS, ReasoningBudgetPreset } from "./chatStream";

const KEY = "llama-forge-settings";

/** Working in a folder is left out: it lets the model read files unasked, so it starts off. */
export type SavedSettings = {
  binaryPath: string;
  modelPath: string;
  systemPrompt: string;
  serverFlags: ParamValues;
  samplerParams: ParamValues;
  activePersonaId: string | null;
  activeModelId: string | null;
  reasoningBudget: ReasoningBudgetPreset;
  enabledBuiltinToolIds: string[];
  disabledMcpToolNames: string[];
  agentRootPath: string;
  /** The setup screen was finished or skipped. */
  setupDone: boolean;
};

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  typeof value === "object" && value !== null ? (value as Json) : {};
const asText = (value: unknown, fallback: string) =>
  typeof value === "string" ? value : fallback;
const asId = (value: unknown) =>
  typeof value === "string" && value ? value : null;
const asList = (value: unknown) =>
  Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];

function asParams(value: unknown, defs: LlamaParamDef[]): ParamValues {
  const saved = asObject(value);
  const params = getDefaultParams(defs);
  for (const { key, defaultValue, options } of defs) {
    const v = saved[key];
    if (typeof v !== typeof defaultValue) continue;
    if (options && !options.some((o) => o.value === v)) continue;
    params[key] = v as ParamValues[string];
  }
  return params;
}

/** Bad or outdated values fall back to their default one by one. */
export function parseSettings(raw: string | null): SavedSettings {
  let s: Json = {};
  try {
    s = asObject(JSON.parse(raw ?? "null"));
  } catch {
    // Damaged data: start from defaults
  }
  const activePersonaId = asId(s.activePersonaId);
  return {
    binaryPath: asText(s.binaryPath, DEFAULT_BINARY_PATH),
    modelPath: asText(s.modelPath, ""),
    // Without its persona nothing on screen would show this prompt is active
    systemPrompt: activePersonaId ? asText(s.systemPrompt, "") : "",
    serverFlags: asParams(s.serverFlags, SERVER_STARTUP_PARAMS),
    samplerParams: asParams(s.samplerParams, SAMPLING_PARAMS),
    activePersonaId,
    activeModelId: asId(s.activeModelId),
    reasoningBudget:
      REASONING_BUDGET_OPTIONS.find((o) => o.value === s.reasoningBudget)
        ?.value ?? "off",
    enabledBuiltinToolIds: asList(s.enabledBuiltinToolIds),
    disabledMcpToolNames: asList(s.disabledMcpToolNames),
    agentRootPath: asText(s.agentRootPath, ""),
    // Settings saved before the setup screen existed belong to a working install
    setupDone:
      typeof s.setupDone === "boolean"
        ? s.setupDone
        : typeof s.binaryPath === "string",
  };
}

export function loadSettings(): { settings: SavedSettings; firstRun: boolean } {
  const raw = localStorage.getItem(KEY);
  return { settings: parseSettings(raw), firstRun: raw === null };
}

export function saveSettings(settings: SavedSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch (err) {
    console.error("Settings could not be saved", err);
  }
}
