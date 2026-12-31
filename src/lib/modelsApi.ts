export type RouterModelStatus = "loaded" | "unloaded" | "loading" | "unknown";

export type RouterModel = {
  id: string;
  status: RouterModelStatus;
};

export type ModelBadges = {
  params: string | null;
  quant: string | null;
};

type RawModelItem = {
  id?: unknown;
  model?: unknown;
  name?: unknown;
  status?: unknown;
  state?: unknown;
  loaded?: unknown;
  in_cache?: unknown;
  is_loaded?: unknown;
};

type RawModelsResponse = {
  data?: unknown;
  models?: unknown;
};

function parseStatusString(raw: string): RouterModelStatus | null {
  const lower = raw.toLowerCase().trim();
  if (lower.includes("loading")) return "loading";
  if (
    lower.includes("unloaded") ||
    lower === "sleeping" ||
    lower === "stopped" ||
    lower === "idle" ||
    lower === "not_loaded"
  ) {
    return "unloaded";
  }
  if (
    lower.includes("loaded") ||
    lower === "ready" ||
    lower === "running" ||
    lower === "active"
  ) {
    return "loaded";
  }
  return null;
}

function parseModelStatus(item: RawModelItem): RouterModelStatus {
  const s = item.status;
  if (typeof s === "string") {
    const parsed = parseStatusString(s);
    if (parsed) return parsed;
  } else if (s && typeof s === "object") {
    const obj = s as { value?: unknown; state?: unknown; status?: unknown };
    for (const candidate of [obj.value, obj.state, obj.status]) {
      if (typeof candidate === "string") {
        const parsed = parseStatusString(candidate);
        if (parsed) return parsed;
      }
    }
  }

  if (typeof item.state === "string") {
    const parsed = parseStatusString(item.state);
    if (parsed) return parsed;
  }

  if (typeof item.loaded === "boolean") {
    return item.loaded ? "loaded" : "unloaded";
  }
  if (typeof item.is_loaded === "boolean") {
    return item.is_loaded ? "loaded" : "unloaded";
  }

  return "unloaded";
}

function extractModelId(item: RawModelItem): string | null {
  for (const candidate of [item.id, item.model, item.name]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function extractModelItems(payload: unknown): RawModelItem[] {
  if (Array.isArray(payload)) return payload as RawModelItem[];
  if (payload && typeof payload === "object") {
    const obj = payload as RawModelsResponse;
    if (Array.isArray(obj.data)) return obj.data as RawModelItem[];
    if (Array.isArray(obj.models)) return obj.models as RawModelItem[];
  }
  return [];
}

/**
 * Fetches models following llama.cpp router mode docs:
 * Queries GET /models first (includes live status: loaded | loading | unloaded),
 * falling back to GET /v1/models for compatibility with non-router servers.
 */
export async function fetchModels(port: number): Promise<RouterModel[]> {
  const endpoints = [
    `http://127.0.0.1:${port}/models`,
    `http://127.0.0.1:${port}/v1/models`,
  ];

  let lastError: Error | null = null;

  for (const url of endpoints) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        lastError = new Error(`GET ${url} failed with HTTP ${response.status}`);
        continue;
      }
      const payload: unknown = await response.json();
      const items = extractModelItems(payload);
      const parsed: RouterModel[] = [];
      for (const item of items) {
        const id = extractModelId(item);
        if (!id) continue;
        parsed.push({ id, status: parseModelStatus(item) });
      }
      return parsed;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error("Failed to fetch models from llama-server");
}

/**
 * Loads a model in llama.cpp router mode.
 * Returns "loaded" if already running/loaded instead of throwing a 400 error.
 */
export async function loadRouterModel(
  port: number,
  modelId: string,
): Promise<"loading" | "already_loaded"> {
  const response = await fetch(`http://127.0.0.1:${port}/models/load`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: modelId }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    if (
      response.status === 400 &&
      /already\s+(running|loaded)/i.test(text)
    ) {
      return "already_loaded";
    }
    throw new Error(
      `POST /models/load failed (HTTP ${response.status})${text ? `: ${text}` : ""}`,
    );
  }
  return "loading";
}

/**
 * Unloads a model in llama.cpp router mode.
 * Returns "already_unloaded" if the server says it isn't running.
 */
export async function unloadRouterModel(
  port: number,
  modelId: string,
): Promise<"unloading" | "already_unloaded"> {
  const response = await fetch(`http://127.0.0.1:${port}/models/unload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: modelId }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    if (
      response.status === 400 &&
      /not\s+(running|loaded)|unknown\s+model/i.test(text)
    ) {
      return "already_unloaded";
    }
    throw new Error(
      `POST /models/unload failed (HTTP ${response.status})${text ? `: ${text}` : ""}`,
    );
  }
  return "unloading";
}

/**
 * Polls GET /models until the target model reaches `desired` status
 * (since llama.cpp router mode loads/unloads child processes asynchronously).
 */
export async function waitForModelStatus(
  port: number,
  modelId: string,
  desired: "loaded" | "unloaded",
  onUpdate: (models: RouterModel[]) => void,
  timeoutMs = 60_000,
): Promise<RouterModel[]> {
  const deadline = Date.now() + timeoutMs;
  let latest: RouterModel[] = [];

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    try {
      latest = await fetchModels(port);
      const found = latest.find((m) => m.id === modelId);
      onUpdate(latest);
      if (!found) continue;
      if (found.status === desired) {
        return latest;
      }
    } catch {
      // Transient fetch error while child process spins up/down
    }
  }

  return latest;
}

export function parseModelBadges(modelId: string): ModelBadges {
  const paramsMatch = modelId.match(
    /(?:^|[-_./\s])(\d+(?:\.\d+)?[bBmM](?:-A\d+[bBmM])?)(?=$|[-_./\s])/,
  );
  const quantMatch = modelId.match(
    /(?:^|[-_./\s])((?:UD-)?(?:IQ\d_[A-Z]+|Q\d+(?:_[A-Z0-9]+)*|F16|F32|BF16|FP16|FP8))(?:(?=$|[-_./\s]))/i,
  );
  return {
    params: paramsMatch ? paramsMatch[1].toUpperCase() : null,
    quant: quantMatch ? quantMatch[1].toUpperCase() : null,
  };
}

export function matchModelIdFromPath(
  modelPath: string,
  models: RouterModel[],
): string | null {
  const trimmed = modelPath.trim();
  if (!trimmed || models.length === 0) return null;

  const base = trimmed.split(/[/\\]/).pop() ?? trimmed;
  const baseNoExt = base.replace(/\.gguf$/i, "");

  return (
    models.find((m) => m.id === trimmed)?.id ??
    models.find((m) => m.id === base)?.id ??
    models.find((m) => m.id === baseNoExt)?.id ??
    models.find((m) => m.id.toLowerCase() === baseNoExt.toLowerCase())?.id ??
    null
  );
}
