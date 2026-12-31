export type ParamType = "number" | "select" | "boolean" | "text";

export type ParamOption = {
  label: string;
  value: string;
};

export type ParamValue = string | number | boolean;

export type LlamaParamDef = {
  key: string;
  flag: string;
  label: string;
  description: string;
  type: ParamType;
  min?: number;
  max?: number;
  step?: number;
  options?: ParamOption[];
  defaultValue: ParamValue;
};

export type ParamValues = Record<string, ParamValue>;

export const DEFAULT_BINARY_PATH = "~/llama.cpp/build/bin/llama-server";

/**
 * Group A — Server Startup Flags (2026 llama.cpp compliant).
 * Changing any of these requires restarting llama-server.
 */
export const SERVER_STARTUP_PARAMS: LlamaParamDef[] = [
  {
    key: "models_dir",
    flag: "--models-dir",
    label: "Models Directory (Router Mode)",
    description:
      "Directory of .gguf models for llama-server router mode. When set, models load on demand by name without restarting.",
    type: "text",
    defaultValue: "~/Projects/python_projects/models",
  },
  {
    key: "models_max",
    flag: "--models-max",
    label: "Max Loaded Models",
    description:
      "Maximum number of models kept resident in memory in router mode (1 swaps models automatically to fit VRAM).",
    type: "number",
    min: 1,
    max: 4,
    step: 1,
    defaultValue: 1,
  },
  {
    key: "device",
    flag: "--device",
    label: "Compute Device",
    description:
      "Backend device name to run inference on (e.g., Vulkan0, Vulkan1, CUDA0). Leave empty for default.",
    type: "text",
    defaultValue: "Vulkan0",
  },
  {
    key: "reasoning",
    flag: "--reasoning",
    label: "Reasoning Mode",
    description:
      "Enable or disable built-in reasoning / thinking output mode in llama-server.",
    type: "select",
    options: [
      { label: "Off", value: "off" },
      { label: "On", value: "on" },
    ],
    defaultValue: "off",
  },
  {
    key: "ctx_size",
    flag: "--ctx-size",
    label: "Context Size (-c)",
    description:
      "Token context window size. Larger windows hold more conversation history but significantly increase KV cache VRAM usage.",
    type: "number",
    min: 512,
    max: 32768,
    step: 512,
    defaultValue: 4096,
  },
  {
    key: "gpu_layers",
    flag: "--gpu-layers",
    label: "GPU Layers (-ngl)",
    description:
      'Layers to offload to GPU: "auto", "all", or an integer from 0 to 99. More layers speed up inference and use more VRAM.',
    type: "text",
    defaultValue: "auto",
  },
  {
    key: "fit",
    flag: "--fit",
    label: "Auto-Fit Memory (-fit)",
    description:
      'Automatically adjust offload/context to fit memory. Defaults to "off" so you keep exact manual control over VRAM.',
    type: "select",
    options: [
      { label: "Off (manual control)", value: "off" },
      { label: "On (auto-fit)", value: "on" },
    ],
    defaultValue: "off",
  },
  {
    key: "flash_attn",
    flag: "--flash-attn",
    label: "Flash Attention (-fa)",
    description:
      "Reduces attention memory footprint and speeds up prompt processing on supported GPUs.",
    type: "select",
    options: [
      { label: "Auto", value: "auto" },
      { label: "On", value: "on" },
      { label: "Off", value: "off" },
    ],
    defaultValue: "auto",
  },
  {
    key: "cache_type_k",
    flag: "--cache-type-k",
    label: "KV Cache Key Type (-ctk)",
    description:
      "Precision for Key KV cache. q8_0 or q4_0 cuts VRAM usage with minimal quality loss on long contexts.",
    type: "select",
    options: [
      { label: "q8_0 (balanced)", value: "q8_0" },
      { label: "f16 (highest precision)", value: "f16" },
      { label: "q4_0 (lowest VRAM)", value: "q4_0" },
    ],
    defaultValue: "q8_0",
  },
  {
    key: "cache_type_v",
    flag: "--cache-type-v",
    label: "KV Cache Value Type (-ctv)",
    description:
      "Precision for Value KV cache. Lowering precision saves VRAM; requires Flash Attention for quantized V cache.",
    type: "select",
    options: [
      { label: "q8_0 (balanced)", value: "q8_0" },
      { label: "f16 (highest precision)", value: "f16" },
      { label: "q4_0 (lowest VRAM)", value: "q4_0" },
    ],
    defaultValue: "q8_0",
  },
  {
    key: "batch_size",
    flag: "--batch-size",
    label: "Batch Size (-b)",
    description:
      "Logical maximum batch size for prompt evaluation. Higher values speed up long prompts at modest memory cost.",
    type: "number",
    min: 64,
    max: 16384,
    step: 64,
    defaultValue: 2048,
  },
  {
    key: "ubatch_size",
    flag: "--ubatch-size",
    label: "Micro-Batch Size (-ub)",
    description:
      "Physical micro-batch size processed per GPU pass. Must be <= batch size; lower it if prompt processing OOMs.",
    type: "number",
    min: 32,
    max: 4096,
    step: 32,
    defaultValue: 512,
  },
  {
    key: "load_mode",
    flag: "--load-mode",
    label: "Load Mode (-lm)",
    description:
      "Controls how model weights are loaded into memory (mmap, mlock, combined, or direct I/O).",
    type: "select",
    options: [
      { label: "auto", value: "auto" },
      { label: "none", value: "none" },
      { label: "mmap", value: "mmap" },
      { label: "mlock", value: "mlock" },
      { label: "mmap+mlock", value: "mmap+mlock" },
      { label: "dio", value: "dio" },
    ],
    defaultValue: "auto",
  },
  {
    key: "parallel",
    flag: "--parallel",
    label: "Parallel Slots (-np)",
    description:
      "Number of concurrent request slots. Each slot divides or multiplies total KV cache memory depending on context.",
    type: "number",
    min: 1,
    max: 16,
    step: 1,
    defaultValue: 1,
  },
  {
    key: "threads",
    flag: "--threads",
    label: "CPU Threads (-t)",
    description:
      "CPU threads used for non-offloaded layers. Leave at 0 to let llama-server pick automatically.",
    type: "number",
    min: 0,
    max: 256,
    step: 1,
    defaultValue: 0,
  },
];

/**
 * Group B — Live Sampling Parameters (sent per request in /v1/chat/completions JSON).
 * Changes apply immediately on the next request without restarting the server.
 */
export const SAMPLING_PARAMS: LlamaParamDef[] = [
  {
    key: "temperature",
    flag: "temperature",
    label: "Temperature",
    description:
      "Controls randomness. Lower values are more focused and deterministic; higher values are more creative.",
    type: "number",
    min: 0,
    max: 2,
    step: 0.05,
    defaultValue: 0.7,
  },
  {
    key: "top_p",
    flag: "top_p",
    label: "Top P",
    description:
      "Nucleus sampling cutoff: only consider tokens whose cumulative probability reaches this threshold.",
    type: "number",
    min: 0,
    max: 1,
    step: 0.05,
    defaultValue: 0.9,
  },
  {
    key: "top_k",
    flag: "top_k",
    label: "Top K",
    description:
      "Limit sampling to the K most likely next tokens. Set to 0 to disable.",
    type: "number",
    min: 0,
    max: 200,
    step: 1,
    defaultValue: 40,
  },
  {
    key: "min_p",
    flag: "min_p",
    label: "Min P",
    description:
      "Discard tokens whose probability is below min_p times the most likely token's probability.",
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    defaultValue: 0.05,
  },
  {
    key: "repeat_penalty",
    flag: "repeat_penalty",
    label: "Repeat Penalty",
    description:
      "Penalize recently generated tokens to reduce looping. 1.0 disables the penalty.",
    type: "number",
    min: 0.5,
    max: 2,
    step: 0.05,
    defaultValue: 1.1,
  },
  {
    key: "presence_penalty",
    flag: "presence_penalty",
    label: "Presence Penalty",
    description:
      "Flat penalty applied to tokens that have already appeared, encouraging new topics.",
    type: "number",
    min: -2,
    max: 2,
    step: 0.05,
    defaultValue: 0,
  },
  {
    key: "frequency_penalty",
    flag: "frequency_penalty",
    label: "Frequency Penalty",
    description:
      "Scales penalty by how often a token has already appeared in the output.",
    type: "number",
    min: -2,
    max: 2,
    step: 0.05,
    defaultValue: 0,
  },
  {
    key: "max_tokens",
    flag: "max_tokens",
    label: "Max Tokens",
    description:
      "Maximum number of tokens to generate per reply. Set to -1 for no explicit limit.",
    type: "number",
    min: -1,
    max: 32768,
    step: 64,
    defaultValue: 2048,
  },
  {
    key: "seed",
    flag: "seed",
    label: "Seed",
    description:
      "Random seed for reproducible outputs. Use -1 for a random seed on every request.",
    type: "number",
    min: -1,
    max: 2147483647,
    step: 1,
    defaultValue: -1,
  },
  {
    key: "stop",
    flag: "stop",
    label: "Stop Sequences",
    description:
      "Comma-separated strings that stop generation when encountered (leave empty for none).",
    type: "text",
    defaultValue: "",
  },
];

export function getDefaultParams(params: LlamaParamDef[]): ParamValues {
  const values: ParamValues = {};
  for (const param of params) {
    values[param.key] = param.defaultValue;
  }
  return values;
}

export function isRouterMode(values: ParamValues): boolean {
  return String(values.models_dir ?? "").trim().length > 0;
}

/**
 * Converts Group A parameter values into llama-server CLI arguments.
 */
export function buildServerArgs(values: ParamValues): string[] {
  const args: string[] = [];
  const routerMode = isRouterMode(values);

  for (const param of SERVER_STARTUP_PARAMS) {
    if (param.key === "models_max" && !routerMode) {
      continue;
    }

    const raw = values[param.key];
    if (raw === undefined || raw === null) continue;

    if (param.type === "boolean") {
      if (raw === true) {
        args.push(param.flag);
      }
      continue;
    }

    if (param.key === "threads") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) continue;
      args.push(param.flag, String(Math.floor(n)));
      continue;
    }

    const str = String(raw).trim();
    if (str === "") continue;
    args.push(param.flag, str);
  }

  return args;
}

/**
 * Deterministic FNV-1a 64-bit hash used for dirty-config detection.
 * In router mode (--models-dir set), only Group A flags are hashed so
 * switching models/Personas does not force a server restart.
 */
export function computeServerConfigHash(
  modelPath: string,
  values: ParamValues,
): string {
  const routerMode = isRouterMode(values);
  const canonicalFlags = SERVER_STARTUP_PARAMS.map((param) => [
    param.key,
    values[param.key] ?? param.defaultValue,
  ]);
  const payload = JSON.stringify({
    model_path: routerMode ? "" : modelPath.trim(),
    flags: canonicalFlags,
  });

  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;

  for (let i = 0; i < payload.length; i++) {
    hash ^= BigInt(payload.charCodeAt(i));
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, "0");
}

export function extractModelName(modelPath: string): string {
  const trimmed = modelPath.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed;
}
