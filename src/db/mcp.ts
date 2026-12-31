import Database from "@tauri-apps/plugin-sql";

const DB_URL = "sqlite:llama-forge.db";

export type McpTransport = "stdio" | "http";

export type McpServerRow = {
  id: string;
  name: string;
  transport: McpTransport;
  command: string;
  args_json: string;
  env_json: string;
  url: string;
  headers_json?: string;
  enabled: number;
  auto_approve_json: string;
  updated_at: string;
};

export type McpServer = {
  id: string;
  name: string;
  transport: McpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  enabled: boolean;
  auto_approve: string[];
  updated_at: string;
};

export type McpServerInput = {
  name: string;
  transport: McpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  enabled: boolean;
  auto_approve: string[];
};

export type McpToolInfo = {
  server_id: string;
  server_name: string;
  server_slug: string;
  name: string;
  namespaced_name: string;
  description: string;
  input_schema: Record<string, unknown>;
};

export type McpConnectResult = {
  server_id: string;
  server_slug: string;
  transport: string;
  tools: McpToolInfo[];
};

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `mcp-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    // Fallback
  }
  return [];
}

function parseStringMap(raw?: string): Record<string, string> {
  if (!raw) return {};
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

function hydrate(row: McpServerRow): McpServer {
  return {
    id: row.id,
    name: row.name,
    transport: row.transport === "http" ? "http" : "stdio",
    command: row.command ?? "",
    args: parseStringArray(row.args_json),
    env: parseStringMap(row.env_json),
    url: row.url ?? "",
    headers: parseStringMap(row.headers_json),
    enabled: Boolean(row.enabled),
    auto_approve: parseStringArray(row.auto_approve_json),
    updated_at: row.updated_at,
  };
}

async function getDb(): Promise<Database> {
  return Database.load(DB_URL);
}

export async function listMcpServers(): Promise<McpServer[]> {
  const db = await getDb();
  const rows = await db.select<McpServerRow[]>(
    `SELECT id, name, transport, command, args_json, env_json, url, headers_json, enabled, auto_approve_json, updated_at
     FROM mcp_servers
     ORDER BY updated_at DESC`,
  );
  return rows.map(hydrate);
}

export async function createMcpServer(input: McpServerInput): Promise<McpServer> {
  const db = await getDb();
  const id = generateId();
  const updatedAt = new Date().toISOString();
  const argsJson = JSON.stringify(input.args);
  const envJson = JSON.stringify(input.env);
  const headersJson = JSON.stringify(input.headers);
  const autoApproveJson = JSON.stringify(input.auto_approve);

  await db.execute(
    `INSERT INTO mcp_servers (id, name, transport, command, args_json, env_json, url, headers_json, enabled, auto_approve_json, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      input.name.trim(),
      input.transport,
      input.command.trim(),
      argsJson,
      envJson,
      input.url.trim(),
      headersJson,
      input.enabled ? 1 : 0,
      autoApproveJson,
      updatedAt,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    transport: input.transport,
    command: input.command.trim(),
    args_json: argsJson,
    env_json: envJson,
    url: input.url.trim(),
    headers_json: headersJson,
    enabled: input.enabled ? 1 : 0,
    auto_approve_json: autoApproveJson,
    updated_at: updatedAt,
  });
}

export async function updateMcpServer(
  id: string,
  input: McpServerInput,
): Promise<McpServer> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();
  const argsJson = JSON.stringify(input.args);
  const envJson = JSON.stringify(input.env);
  const headersJson = JSON.stringify(input.headers);
  const autoApproveJson = JSON.stringify(input.auto_approve);

  await db.execute(
    `UPDATE mcp_servers
     SET name = $1,
         transport = $2,
         command = $3,
         args_json = $4,
         env_json = $5,
         url = $6,
         headers_json = $7,
         enabled = $8,
         auto_approve_json = $9,
         updated_at = $10
     WHERE id = $11`,
    [
      input.name.trim(),
      input.transport,
      input.command.trim(),
      argsJson,
      envJson,
      input.url.trim(),
      headersJson,
      input.enabled ? 1 : 0,
      autoApproveJson,
      updatedAt,
      id,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    transport: input.transport,
    command: input.command.trim(),
    args_json: argsJson,
    env_json: envJson,
    url: input.url.trim(),
    headers_json: headersJson,
    enabled: input.enabled ? 1 : 0,
    auto_approve_json: autoApproveJson,
    updated_at: updatedAt,
  });
}

export async function deleteMcpServer(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM mcp_servers WHERE id = $1", [id]);
}
