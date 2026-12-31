import Database from "@tauri-apps/plugin-sql";

const DB_URL = "sqlite:llama-forge.db";

export type SkillTriggerMode = "always" | "manual";

export type SkillRow = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  trigger_mode: string;
  enabled: number;
  updated_at: string;
};

export type Skill = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  trigger_mode: SkillTriggerMode;
  enabled: boolean;
  updated_at: string;
};

export type SkillInput = {
  name: string;
  description: string;
  instructions: string;
  trigger_mode: SkillTriggerMode;
  enabled: boolean;
};

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `skill-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function hydrate(row: SkillRow): Skill {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    instructions: row.instructions ?? "",
    trigger_mode: row.trigger_mode === "manual" ? "manual" : "always",
    enabled: Boolean(row.enabled),
    updated_at: row.updated_at,
  };
}

async function getDb(): Promise<Database> {
  return Database.load(DB_URL);
}

export async function listSkills(): Promise<Skill[]> {
  const db = await getDb();
  const rows = await db.select<SkillRow[]>(
    `SELECT id, name, description, instructions, trigger_mode, enabled, updated_at
     FROM skills
     ORDER BY updated_at DESC`,
  );
  return rows.map(hydrate);
}

export async function createSkill(input: SkillInput): Promise<Skill> {
  const db = await getDb();
  const id = generateId();
  const updatedAt = new Date().toISOString();

  await db.execute(
    `INSERT INTO skills (id, name, description, instructions, trigger_mode, enabled, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.name.trim(),
      input.description.trim(),
      input.instructions,
      input.trigger_mode,
      input.enabled ? 1 : 0,
      updatedAt,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    instructions: input.instructions,
    trigger_mode: input.trigger_mode,
    enabled: input.enabled ? 1 : 0,
    updated_at: updatedAt,
  });
}

export async function updateSkill(id: string, input: SkillInput): Promise<Skill> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();

  await db.execute(
    `UPDATE skills
     SET name = $1,
         description = $2,
         instructions = $3,
         trigger_mode = $4,
         enabled = $5,
         updated_at = $6
     WHERE id = $7`,
    [
      input.name.trim(),
      input.description.trim(),
      input.instructions,
      input.trigger_mode,
      input.enabled ? 1 : 0,
      updatedAt,
      id,
    ],
  );

  return hydrate({
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    instructions: input.instructions,
    trigger_mode: input.trigger_mode,
    enabled: input.enabled ? 1 : 0,
    updated_at: updatedAt,
  });
}

export async function deleteSkill(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM skills WHERE id = $1", [id]);
}

/**
 * Parses a SKILL.md string with optional YAML frontmatter (`name`, `description`)
 * into a SkillInput object.
 */
export function parseSkillMarkdown(raw: string): SkillInput {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  let name = "Imported Skill";
  let description = "";
  let body = normalized;

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const frontmatter = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of frontmatter.split("\n")) {
      const m = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim().replace(/^["']|["']$/g, "");
      if (key === "name" && val) name = val;
      if (key === "description" && val) description = val;
    }
  } else {
    const h1 = normalized.match(/^#\s+(.+)$/m);
    if (h1) name = h1[1].trim();
  }

  return {
    name,
    description,
    instructions: body,
    trigger_mode: "always",
    enabled: true,
  };
}

export function buildSkillsSystemAppendix(skills: Skill[]): string {
  const active = skills.filter((s) => s.enabled && s.instructions.trim().length > 0);
  if (active.length === 0) return "";
  const sections = active.map(
    (s) => `### Skill: ${s.name}\n${s.description ? `${s.description}\n\n` : ""}${s.instructions.trim()}`,
  );
  return `\n\n## Active Skills\nFollow the instructions below when relevant:\n\n${sections.join("\n\n---\n\n")}`;
}
