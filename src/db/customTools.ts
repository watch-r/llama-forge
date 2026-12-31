import Database from "@tauri-apps/plugin-sql";

const DB_URL = "sqlite:llama-forge.db";

export type CustomToolRow = {
  id: string;
  name: string;
  description: string;
  parameters_json: string;
  http_method: string;
  url_template: string;
  headers_json: string;
  enabled: number;
  updated_at: string;
};

export type CustomTool = {
  id: string;
  name: string;
  namespaced_name: string;
  description: string;
  parameters: Record<string, unknown>;
  http_method: "GET" | "POST" | "PUT" | "DELETE";
  url_template: string;
  headers: Record<string, string>;
  enabled: boolean;
  updated_at: string;
};

export type CustomToolInput = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  http_method: "GET" | "POST" | "PUT" | "DELETE";
  url_template: string;
  headers: Record<string, string>;
  enabled: boolean;
};

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ctool-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function slug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "tool"
  );
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fallback
  }
  return { type: "object", properties: {} };
}

function parseHeaders(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        out[k] = String(v);
      }
      return out;
    }
  } catch {
    // Fallback
  }
  return {};
}

function hydrate(row: CustomToolRow): CustomTool {
  const method = row.http_method.toUpperCase();
  const safeMethod =
    method === "POST" || method === "PUT" || method === "DELETE"
      ? method
      : "GET";
  return {
    id: row.id,
    name: row.name,
    namespaced_name: `custom__${slug(row.name)}`,
    description: row.description ?? "",
    parameters: parseJsonObject(row.parameters_json),
    http_method: safeMethod,
    url_template: row.url_template ?? "",
    headers: parseHeaders(row.headers_json),
    enabled: Boolean(row.enabled),
    updated_at: row.updated_at,
  };
}

async function getDb(): Promise<Database> {
  return Database.load(DB_URL);
}

export async function listCustomTools(): Promise<CustomTool[]> {
  const db = await getDb();
  const rows = await db.select<CustomToolRow[]>(
    `SELECT id, name, description, parameters_json, http_method, url_template, headers_json, enabled, updated_at
     FROM custom_tools
     ORDER BY updated_at DESC`,
  );
  return rows.map(hydrate);
}

export async function createCustomTool(
  input: CustomToolInput,
): Promise<CustomTool> {
  const db = await getDb();
  const id = generateId();
  const updatedAt = new Date().toISOString();
  const parametersJson = JSON.stringify(input.parameters);
  const headersJson = JSON.stringify(input.headers);

  await db.execute(
    `INSERT INTO custom_tools (id, name, description, parameters_json, http_method, url_template, headers_json, enabled, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      input.name.trim(),
      input.description.trim(),
      parametersJson,
      input.http_method,
      input.url_template.trim(),
      headersJson,
      input.enabled ? 1 : 0,
      updatedAt,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    parameters_json: parametersJson,
    http_method: input.http_method,
    url_template: input.url_template.trim(),
    headers_json: headersJson,
    enabled: input.enabled ? 1 : 0,
    updated_at: updatedAt,
  });
}

export async function updateCustomTool(
  id: string,
  input: CustomToolInput,
): Promise<CustomTool> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();
  const parametersJson = JSON.stringify(input.parameters);
  const headersJson = JSON.stringify(input.headers);

  await db.execute(
    `UPDATE custom_tools
     SET name = $1,
         description = $2,
         parameters_json = $3,
         http_method = $4,
         url_template = $5,
         headers_json = $6,
         enabled = $7,
         updated_at = $8
     WHERE id = $9`,
    [
      input.name.trim(),
      input.description.trim(),
      parametersJson,
      input.http_method,
      input.url_template.trim(),
      headersJson,
      input.enabled ? 1 : 0,
      updatedAt,
      id,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    parameters_json: parametersJson,
    http_method: input.http_method,
    url_template: input.url_template.trim(),
    headers_json: headersJson,
    enabled: input.enabled ? 1 : 0,
    updated_at: updatedAt,
  });
}

export async function deleteCustomTool(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM custom_tools WHERE id = $1", [id]);
}

export function interpolateUrlTemplate(
  template: string,
  args: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const val = args[key];
    return val === undefined || val === null ? "" : encodeURIComponent(String(val));
  });
}
