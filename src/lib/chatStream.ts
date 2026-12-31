import { ParamValues } from "../config/llamaParams";
import { ChatMessage, MessageMetrics } from "../db/chat";

export type ReasoningBudgetPreset = "off" | "low" | "medium" | "high" | "max";

export const REASONING_BUDGET_OPTIONS: Array<{
  value: ReasoningBudgetPreset;
  label: string;
  tokens: number | null;
}> = [
  { value: "off", label: "Off", tokens: 0 },
  { value: "low", label: "Low (512)", tokens: 512 },
  { value: "medium", label: "Medium (2048)", tokens: 2048 },
  { value: "high", label: "High (8192)", tokens: 8192 },
  { value: "max", label: "Max (unlimited)", tokens: -1 },
];

export type ApiToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type ApiToolDef = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ApiChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ApiToolCall[] }
  | { role: "tool"; tool_call_id: string; name?: string; content: string };

/**
 * Normalizes chat history so Jinja chat templates always receive a valid,
 * strictly alternating role sequence:
 * - At most one leading system message (if non-empty)
 * - Only non-empty user/assistant turns
 * - Drops any leading assistant turns so conversation starts with user
 * - Merges consecutive same-role turns with "\n\n"
 */
export function normalizeMessagesForChat(
  systemPrompt: string,
  messages: Array<Pick<ChatMessage, "role" | "content">>,
): ApiChatMessage[] {
  const normalized: ApiChatMessage[] = [];
  const trimmedSystem = systemPrompt.trim();
  if (trimmedSystem.length > 0) {
    normalized.push({ role: "system", content: trimmedSystem });
  }

  for (const msg of messages) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const content = msg.content.trim();
    if (!content) continue;

    // Skip leading assistant turns until we see the first user turn
    const hasConversationTurn = normalized.some((m) => m.role !== "system");
    if (!hasConversationTurn && msg.role === "assistant") continue;

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = `${prev.content}\n\n${content}`;
    } else {
      normalized.push({ role: msg.role, content });
    }
  }

  return normalized;
}

type StreamChatParams = {
  port: number;
  model: string;
  messages: ApiChatMessage[];
  samplerParams: ParamValues;
  reasoningBudget: ReasoningBudgetPreset;
  tools?: ApiToolDef[];
  signal: AbortSignal;
  onToken: (token: string) => void;
  onThinking?: (token: string) => void;
};

type SseToolCallDelta = {
  index?: number;
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
};

type SseChunk = {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: SseToolCallDelta[];
    };
    message?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  timings?: {
    prompt_n?: number;
    predicted_n?: number;
    prompt_ms?: number;
    predicted_ms?: number;
    prompt_per_second?: number;
    predicted_per_second?: number;
  };
};

function buildSamplingBody(
  samplerParams: ParamValues,
  reasoningBudget: ReasoningBudgetPreset,
): Record<string, unknown> {
  const stopRaw = String(samplerParams.stop ?? "").trim();
  const stop = stopRaw
    ? stopRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const body: Record<string, unknown> = {
    temperature: Number(samplerParams.temperature ?? 0.7),
    top_p: Number(samplerParams.top_p ?? 0.9),
    top_k: Number(samplerParams.top_k ?? 40),
    min_p: Number(samplerParams.min_p ?? 0.05),
    repeat_penalty: Number(samplerParams.repeat_penalty ?? 1.1),
    presence_penalty: Number(samplerParams.presence_penalty ?? 0),
    frequency_penalty: Number(samplerParams.frequency_penalty ?? 0),
    max_tokens: Number(samplerParams.max_tokens ?? 2048),
    seed: Number(samplerParams.seed ?? -1),
  };

  if (stop && stop.length > 0) {
    body.stop = stop;
  }

  if (reasoningBudget === "off") {
    body.chat_template_kwargs = { enable_thinking: false };
    body.reasoning_budget = 0;
  } else {
    const option = REASONING_BUDGET_OPTIONS.find(
      (opt) => opt.value === reasoningBudget,
    );
    if (option && option.tokens !== null) {
      body.reasoning_budget = option.tokens;
    }
  }

  return body;
}

export async function streamChatCompletion({
  port,
  model,
  messages,
  samplerParams,
  reasoningBudget,
  tools,
  signal,
  onToken,
  onThinking,
}: StreamChatParams): Promise<{
  content: string;
  metrics: MessageMetrics;
  toolCalls: ApiToolCall[];
}> {
  const trimmedModel = model.trim();
  if (!trimmedModel) {
    throw new Error("No model selected. Pick a model from /v1/models first.");
  }

  const startedAt = performance.now();
  const url = `http://127.0.0.1:${port}/v1/chat/completions`;

  const requestBody: Record<string, unknown> = {
    model: trimmedModel,
    messages,
    ...buildSamplingBody(samplerParams, reasoningBudget),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const isTemplateErr =
      response.status === 400 &&
      /template|parser|alternate|roles|jinja/i.test(errText);
    const rolesSuffix = isTemplateErr
      ? ` | Normalized roles sent: [${messages.map((m) => m.role).join(", ")}]`
      : "";
    throw new Error(
      `HTTP ${response.status} from llama-server${errText ? `: ${errText}` : ""}${rolesSuffix}`,
    );
  }

  if (!response.body) {
    throw new Error("Response body is empty (streaming not supported).");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let metrics: MessageMetrics = { total_ms: 0 };
  const toolCallMap = new Map<number, ApiToolCall>();

  const handleLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;

    let chunk: SseChunk;
    try {
      chunk = JSON.parse(data) as SseChunk;
    } catch {
      return;
    }

    const deltaObj = chunk.choices?.[0]?.delta;
    const delta = deltaObj?.content;
    if (typeof delta === "string" && delta.length > 0) {
      content += delta;
      onToken(delta);
    }

    if (deltaObj?.reasoning_content) {
      onThinking?.(deltaObj.reasoning_content);
    }

    if (Array.isArray(deltaObj?.tool_calls)) {
      for (const tc of deltaObj.tool_calls) {
        const idx = typeof tc.index === "number" ? tc.index : 0;
        const existing = toolCallMap.get(idx) ?? {
          id: tc.id || `call_${idx}_${Date.now()}`,
          type: "function" as const,
          function: { name: "", arguments: "" },
        };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) {
          existing.function.name += tc.function.name;
        }
        if (tc.function?.arguments) {
          existing.function.arguments += tc.function.arguments;
        }
        toolCallMap.set(idx, existing);
      }
    }

    if (chunk.usage) {
      metrics = {
        ...metrics,
        prompt_tokens: chunk.usage.prompt_tokens ?? metrics.prompt_tokens,
        completion_tokens:
          chunk.usage.completion_tokens ?? metrics.completion_tokens,
        total_tokens: chunk.usage.total_tokens ?? metrics.total_tokens,
      };
    }

    if (chunk.timings) {
      metrics = {
        ...metrics,
        prompt_tokens: chunk.timings.prompt_n ?? metrics.prompt_tokens,
        completion_tokens:
          chunk.timings.predicted_n ?? metrics.completion_tokens,
        prompt_ms: chunk.timings.prompt_ms ?? metrics.prompt_ms,
        predicted_ms: chunk.timings.predicted_ms ?? metrics.predicted_ms,
        prompt_per_second:
          chunk.timings.prompt_per_second ?? metrics.prompt_per_second,
        tokens_per_second:
          chunk.timings.predicted_per_second ?? metrics.tokens_per_second,
      };
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        handleLine(line);
      }
    }
    if (buffer.trim()) {
      handleLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  metrics.total_ms = Math.round(performance.now() - startedAt);
  const toolCalls = Array.from(toolCallMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([, val]) => val)
    .filter((tc) => tc.function.name.trim().length > 0);

  return { content, metrics, toolCalls };
}
