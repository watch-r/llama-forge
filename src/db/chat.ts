import Database from "@tauri-apps/plugin-sql";

const DB_URL = "sqlite:llama-forge.db";

export type SessionRow = {
  id: string;
  title: string;
  persona_id: string | null;
  model_path: string;
  created_at: string;
  updated_at: string;
};

export type MessageMetrics = {
  total_ms: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_per_second?: number;
  tokens_per_second?: number;
  prompt_ms?: number;
  predicted_ms?: number;
};

export type MessageRow = {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metrics_json: string | null;
  created_at: string;
};

export type ChatMessage = Omit<MessageRow, "metrics_json"> & {
  metrics: MessageMetrics | null;
};

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

async function getDb(): Promise<Database> {
  return Database.load(DB_URL);
}

function parseMetrics(raw: string | null): MessageMetrics | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as MessageMetrics;
    }
  } catch {
    // Ignore malformed JSON
  }
  return null;
}

export async function listSessions(): Promise<SessionRow[]> {
  const db = await getDb();
  return db.select<SessionRow[]>(
    "SELECT id, title, persona_id, model_path, created_at, updated_at FROM sessions ORDER BY updated_at DESC",
  );
}

export async function createSession(input: {
  title: string;
  persona_id: string | null;
  model_path: string;
}): Promise<SessionRow> {
  const db = await getDb();
  const id = generateId("session");
  const now = new Date().toISOString();

  await db.execute(
    `INSERT INTO sessions (id, title, persona_id, model_path, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, input.title, input.persona_id, input.model_path, now, now],
  );

  return {
    id,
    title: input.title,
    persona_id: input.persona_id,
    model_path: input.model_path,
    created_at: now,
    updated_at: now,
  };
}

export async function updateSessionMeta(
  id: string,
  updates: { title?: string; persona_id?: string | null; model_path?: string },
): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  const fields: string[] = ["updated_at = $1"];
  const params: unknown[] = [now];
  let idx = 2;

  if (updates.title !== undefined) {
    fields.push(`title = $${idx++}`);
    params.push(updates.title);
  }
  if (updates.persona_id !== undefined) {
    fields.push(`persona_id = $${idx++}`);
    params.push(updates.persona_id);
  }
  if (updates.model_path !== undefined) {
    fields.push(`model_path = $${idx++}`);
    params.push(updates.model_path);
  }

  params.push(id);
  await db.execute(
    `UPDATE sessions SET ${fields.join(", ")} WHERE id = $${idx}`,
    params,
  );
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM messages WHERE session_id = $1", [id]);
  await db.execute("DELETE FROM sessions WHERE id = $1", [id]);
}

export async function listMessages(sessionId: string): Promise<ChatMessage[]> {
  const db = await getDb();
  const rows = await db.select<MessageRow[]>(
    "SELECT id, session_id, role, content, metrics_json, created_at FROM messages WHERE session_id = $1 ORDER BY created_at ASC",
    [sessionId],
  );
  return rows.map((row) => ({
    id: row.id,
    session_id: row.session_id,
    role: row.role,
    content: row.content,
    metrics: parseMetrics(row.metrics_json),
    created_at: row.created_at,
  }));
}

export async function createMessage(input: {
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metrics?: MessageMetrics | null;
}): Promise<ChatMessage> {
  const db = await getDb();
  const id = generateId("msg");
  const now = new Date().toISOString();
  const metricsJson = input.metrics ? JSON.stringify(input.metrics) : null;

  await db.execute(
    `INSERT INTO messages (id, session_id, role, content, metrics_json, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, input.session_id, input.role, input.content, metricsJson, now],
  );

  await db.execute("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
    now,
    input.session_id,
  ]);

  return {
    id,
    session_id: input.session_id,
    role: input.role,
    content: input.content,
    metrics: input.metrics ?? null,
    created_at: now,
  };
}

export async function updateMessageContent(
  id: string,
  content: string,
): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE messages SET content = $1 WHERE id = $2", [
    content,
    id,
  ]);
}

export async function deleteMessagesAfter(
  sessionId: string,
  createdAt: string,
): Promise<void> {
  const db = await getDb();
  await db.execute(
    "DELETE FROM messages WHERE session_id = $1 AND created_at > $2",
    [sessionId, createdAt],
  );
}
