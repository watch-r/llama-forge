import Database from "@tauri-apps/plugin-sql";
import {
  getDefaultParams,
  ParamValues,
  SAMPLING_PARAMS,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";

const DB_URL = "sqlite:llama-forge.db";

export type PersonaRow = {
  id: string;
  name: string;
  description: string;
  model_path: string;
  system_prompt: string;
  server_flags_json: string;
  sampler_params_json: string;
  enabled_mcp_ids_json?: string;
  updated_at: string;
};

export type Persona = {
  id: string;
  name: string;
  description: string;
  model_path: string;
  system_prompt: string;
  server_flags: ParamValues;
  sampler_params: ParamValues;
  server_flags_json: string;
  sampler_params_json: string;
  enabled_mcp_ids: string[];
  updated_at: string;
};

export type PersonaInput = {
  name: string;
  description: string;
  model_path: string;
  system_prompt: string;
  server_flags: ParamValues;
  sampler_params: ParamValues;
  enabled_mcp_ids?: string[];
};

function parseJsonParams(
  raw: string,
  defaults: ParamValues,
): ParamValues {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...defaults, ...(parsed as ParamValues) };
    }
  } catch {
    // Fallback to defaults on malformed JSON
  }
  return { ...defaults };
}

function parseStringArray(raw?: string): string[] {
  if (!raw) return [];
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

function hydratePersona(row: PersonaRow): Persona {
  const defaultServerFlags = getDefaultParams(SERVER_STARTUP_PARAMS);
  const defaultSamplerParams = getDefaultParams(SAMPLING_PARAMS);

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    model_path: row.model_path,
    system_prompt: row.system_prompt,
    server_flags: parseJsonParams(row.server_flags_json, defaultServerFlags),
    sampler_params: parseJsonParams(
      row.sampler_params_json,
      defaultSamplerParams,
    ),
    server_flags_json: row.server_flags_json,
    sampler_params_json: row.sampler_params_json,
    enabled_mcp_ids: parseStringArray(row.enabled_mcp_ids_json),
    updated_at: row.updated_at,
  };
}

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `persona-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

async function getDb(): Promise<Database> {
  return Database.load(DB_URL);
}

export async function listPersonas(): Promise<Persona[]> {
  const db = await getDb();
  const rows = await db.select<PersonaRow[]>(
    "SELECT id, name, description, model_path, system_prompt, server_flags_json, sampler_params_json, enabled_mcp_ids_json, updated_at FROM personas ORDER BY updated_at DESC",
  );
  return rows.map(hydratePersona);
}

export async function createPersona(input: PersonaInput): Promise<Persona> {
  const db = await getDb();
  const id = generateId();
  const updatedAt = new Date().toISOString();
  const serverFlagsJson = JSON.stringify(input.server_flags);
  const samplerParamsJson = JSON.stringify(input.sampler_params);
  const enabledMcpIdsJson = JSON.stringify(input.enabled_mcp_ids ?? []);

  await db.execute(
    `INSERT INTO personas (id, name, description, model_path, system_prompt, server_flags_json, sampler_params_json, enabled_mcp_ids_json, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      input.name.trim(),
      input.description.trim(),
      input.model_path.trim(),
      input.system_prompt,
      serverFlagsJson,
      samplerParamsJson,
      enabledMcpIdsJson,
      updatedAt,
    ],
  );

  return hydratePersona({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    model_path: input.model_path.trim(),
    system_prompt: input.system_prompt,
    server_flags_json: serverFlagsJson,
    sampler_params_json: samplerParamsJson,
    enabled_mcp_ids_json: enabledMcpIdsJson,
    updated_at: updatedAt,
  });
}

export async function updatePersona(
  id: string,
  input: PersonaInput,
): Promise<Persona> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();
  const serverFlagsJson = JSON.stringify(input.server_flags);
  const samplerParamsJson = JSON.stringify(input.sampler_params);
  const enabledMcpIdsJson = JSON.stringify(input.enabled_mcp_ids ?? []);

  await db.execute(
    `UPDATE personas
     SET name = $1,
         description = $2,
         model_path = $3,
         system_prompt = $4,
         server_flags_json = $5,
         sampler_params_json = $6,
         enabled_mcp_ids_json = $7,
         updated_at = $8
     WHERE id = $9`,
    [
      input.name.trim(),
      input.description.trim(),
      input.model_path.trim(),
      input.system_prompt,
      serverFlagsJson,
      samplerParamsJson,
      enabledMcpIdsJson,
      updatedAt,
      id,
    ],
  );

  return hydratePersona({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    model_path: input.model_path.trim(),
    system_prompt: input.system_prompt,
    server_flags_json: serverFlagsJson,
    sampler_params_json: samplerParamsJson,
    enabled_mcp_ids_json: enabledMcpIdsJson,
    updated_at: updatedAt,
  });
}

export async function duplicatePersona(persona: Persona): Promise<Persona> {
  return createPersona({
    name: `${persona.name} (Copy)`,
    description: persona.description,
    model_path: persona.model_path,
    system_prompt: persona.system_prompt,
    server_flags: { ...persona.server_flags },
    sampler_params: { ...persona.sampler_params },
    enabled_mcp_ids: [...persona.enabled_mcp_ids],
  });
}

export async function deletePersona(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM personas WHERE id = $1", [id]);
}
