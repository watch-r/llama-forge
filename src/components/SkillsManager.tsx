import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Plus } from "lucide-react";
import { CustomTool, CustomToolInput } from "../db/customTools";
import {
  parseSkillMarkdown,
  Skill,
  SkillInput,
  SkillTriggerMode,
} from "../db/skills";
import { BUILTIN_TOOLS } from "../lib/builtinTools";
import { SelectMenu } from "./SelectMenu";
import {
  Button,
  DeleteButton,
  EmptyState,
  Field,
  inputClass,
  ListItem,
  Notice,
  RowActions,
  Section,
  Split,
  Switch,
} from "./ui";

type SkillsManagerProps = {
  skills: Skill[];
  customTools: CustomTool[];
  enabledBuiltinToolIds: string[];
  error: string | null;
  onCreate: (input: SkillInput) => Promise<Skill>;
  onUpdate: (id: string, input: SkillInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onToggleSkillEnabled: (skill: Skill) => Promise<void>;
  onToggleBuiltinTool: (toolId: string) => void;
  onCreateCustomTool: (input: CustomToolInput) => Promise<CustomTool>;
  onToggleCustomTool: (tool: CustomTool) => Promise<void>;
  onDeleteCustomTool: (id: string) => Promise<void>;
};

type DraftState = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  description: string;
  instructions: string;
  trigger_mode: SkillTriggerMode;
  enabled: boolean;
};

const TRIGGER_OPTIONS = [
  { label: "Only when I pick it with /", value: "manual" },
  { label: "In every message", value: "always" },
];

const METHOD_OPTIONS = [
  { label: "GET", value: "GET" },
  { label: "POST", value: "POST" },
  { label: "PUT", value: "PUT" },
  { label: "DELETE", value: "DELETE" },
];

const EMPTY_DRAFT: DraftState = {
  mode: "create",
  name: "",
  description: "",
  instructions: "",
  trigger_mode: "manual",
  enabled: true,
};

export function SkillsManager({
  skills,
  customTools,
  enabledBuiltinToolIds,
  error,
  onCreate,
  onUpdate,
  onDelete,
  onToggleSkillEnabled,
  onToggleBuiltinTool,
  onCreateCustomTool,
  onToggleCustomTool,
  onDeleteCustomTool,
}: SkillsManagerProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    skills[0]?.id ?? null,
  );
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  // Direct Custom Tool form state
  const [toolName, setToolName] = useState("");
  const [toolDesc, setToolDesc] = useState("");
  const [toolMethod, setToolMethod] = useState<"GET" | "POST" | "PUT" | "DELETE">("GET");
  const [toolUrl, setToolUrl] = useState("");
  const [toolParamsText, setToolParamsText] = useState(
    '{"type":"object","properties":{"query":{"type":"string","description":"Input parameter"}}}',
  );
  const [toolToken, setToolToken] = useState("");
  const [toolError, setToolError] = useState<string | null>(null);
  const [addingTool, setAddingTool] = useState(false);

  const importRef = useRef<HTMLInputElement | null>(null);

  const openSkill = (skill: Skill) => {
    setLocalError(null);
    setSelectedId(skill.id);
    setDraft({
      mode: "edit",
      id: skill.id,
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      trigger_mode: skill.trigger_mode,
      enabled: skill.enabled,
    });
  };

  // Keep the draft in step with saved skills, but never replace a new one being written
  useEffect(() => {
    if (draft?.mode === "create") return;
    const target = skills.find((s) => s.id === selectedId) ?? skills[0];
    if (target) openSkill(target);
    else setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skills]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
  }, [skills, search]);

  const openNew = () => {
    setLocalError(null);
    setSavedMessage(null);
    setDraft({ ...EMPTY_DRAFT });
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const parsed = parseSkillMarkdown(text);
    const created = await onCreate({ ...parsed, trigger_mode: "manual" });
    openSkill(created);
    setSavedMessage(`Imported "${created.name}".`);
    window.setTimeout(() => setSavedMessage(null), 2200);
  };

  const handleSave = async () => {
    if (!draft) return;
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setLocalError("Skill name is required.");
      return;
    }

    const duplicate = skills.find(
      (s) =>
        s.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
        s.id !== draft.id,
    );
    if (duplicate) {
      setLocalError(
        `A skill named "${duplicate.name}" already exists. Choose a unique name or edit the existing one.`,
      );
      return;
    }

    setLocalError(null);
    setSaving(true);
    try {
      const input: SkillInput = {
        name: trimmedName,
        description: draft.description,
        instructions: draft.instructions,
        trigger_mode: draft.trigger_mode,
        enabled: draft.enabled,
      };
      if (draft.mode === "create") {
        openSkill(await onCreate(input));
        setSavedMessage(`Created "${trimmedName}".`);
      } else if (draft.id) {
        await onUpdate(draft.id, input);
        setSavedMessage(`Saved "${trimmedName}".`);
      }
      window.setTimeout(() => setSavedMessage(null), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustomTool = async () => {
    if (!toolName.trim() || !toolUrl.trim()) {
      setToolError("Enter a name and a URL.");
      return;
    }
    let parameters: Record<string, unknown> = { type: "object", properties: {} };
    if (toolParamsText.trim()) {
      try {
        const parsed = JSON.parse(toolParamsText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setToolError("Inputs must be a JSON object, like {\"type\": \"object\"}.");
          return;
        }
        parameters = parsed as Record<string, unknown>;
      } catch {
        setToolError("Inputs is not valid JSON. Check for missing quotes or commas.");
        return;
      }
    }

    const headers: Record<string, string> = {};
    if (toolToken.trim()) {
      headers.Authorization = `Bearer ${toolToken.trim()}`;
    }

    setToolError(null);
    setAddingTool(true);
    try {
      await onCreateCustomTool({
        name: toolName.trim(),
        description: toolDesc.trim(),
        parameters,
        http_method: toolMethod,
        url_template: toolUrl.trim(),
        headers,
        enabled: true,
      });
      setToolName("");
      setToolDesc("");
      setToolUrl("");
      setToolToken("");
    } catch (err) {
      setToolError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingTool(false);
    }
  };

  const estTokens = draft?.instructions
    ? Math.ceil(draft.instructions.length / 4)
    : 0;

  const cancelNew = () => {
    const back = skills.find((s) => s.id === selectedId) ?? skills[0];
    if (back) openSkill(back);
    else setDraft(null);
  };

  return (
    <Split
      title="Skills and tools"
      search={search}
      onSearch={setSearch}
      actions={
        <>
          <Button icon={Plus} className="flex-1" onClick={openNew}>
            New skill
          </Button>
          <Button icon={FileUp} className="flex-1" onClick={() => importRef.current?.click()}>
            Import
          </Button>
          <input
            ref={importRef}
            type="file"
            accept=".md,.markdown,.txt"
            aria-label="Import a SKILL.md file"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
        </>
      }
      list={
        filtered.length === 0 ? (
          <p className="px-2 text-sm text-dim">
            {skills.length === 0
              ? "Your skills will be listed here."
              : "No skill matches your search."}
          </p>
        ) : (
          filtered.map((s) => (
            <ListItem
              key={s.id}
              title={s.name}
              subtitle={
                !s.enabled ? "Off" : s.trigger_mode === "always" ? "In every message" : `/${s.name}`
              }
              selected={draft?.mode === "edit" && draft.id === s.id}
              onSelect={() => openSkill(s)}
              trailing={
                <>
                  <RowActions>
                    <DeleteButton
                      label={`Delete ${s.name}`}
                      onDelete={() => void onDelete(s.id)}
                    />
                  </RowActions>
                  <Switch
                    checked={s.enabled}
                    onChange={() => void onToggleSkillEnabled(s)}
                    label={`Turn on ${s.name}`}
                  />
                </>
              }
            />
          ))
        )
      }
    >
      {(localError || error) && <Notice tone="bad">{localError || error}</Notice>}

      {!draft ? (
        <div className="pb-8">
          <EmptyState
            title="Reuse instructions in any chat"
            action={
              <>
                <Button variant="primary" onClick={openNew}>
                  New skill
                </Button>
                <Button onClick={() => importRef.current?.click()}>Import SKILL.md</Button>
              </>
            }
          >
            Write a checklist or style guide once, then add it to a message by typing /.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Skill name"
              value={draft.name}
              autoFocus={draft.mode === "create"}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Name this skill"
              className="-ml-2 min-w-0 flex-1 basis-56 rounded-md border border-transparent bg-transparent px-2 py-1 text-xl font-semibold hover:border-line focus:border-straw-ink focus:outline-none"
            />
            {savedMessage && (
              <span role="status" className="text-sm text-dim">
                {savedMessage}
              </span>
            )}
            {draft.mode === "create" && (
              <Button variant="ghost" onClick={cancelNew}>
                Cancel
              </Button>
            )}
            <Button
              variant="primary"
              disabled={saving || !draft.name.trim()}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving" : draft.mode === "create" ? "Create skill" : "Save"}
            </Button>
          </div>
          <div className="grid gap-5 @xl:grid-cols-2">
            <Field label="Description" htmlFor="skill-description">
              <input
                id="skill-description"
                type="text"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="When to use it"
                className={`${inputClass} h-9`}
              />
            </Field>
            <Field label="Use this skill" htmlFor="skill-trigger">
              <SelectMenu
                id="skill-trigger"
                value={draft.trigger_mode}
                options={TRIGGER_OPTIONS}
                onChange={(v) =>
                  setDraft({ ...draft, trigger_mode: v === "always" ? "always" : "manual" })
                }
              />
            </Field>
          </div>
          <Field
            label="Instructions"
            htmlFor="skill-instructions"
            aside={
              <span className="text-xs text-dim">
                about {estTokens.toLocaleString()} tokens
              </span>
            }
          >
            <textarea
              id="skill-instructions"
              rows={9}
              value={draft.instructions}
              onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
              placeholder="Guidelines, checklists or formatting rules. Markdown works."
              className={`${inputClass} py-2 leading-relaxed`}
            />
          </Field>
        </div>
      )}

      <Section
        title="Built-in tools"
        description="Off by default, because small models tend to call tools they don't need."
      >
        <div className="divide-y divide-line/60">
          {BUILTIN_TOOLS.map((t) => (
            <div key={t.id} className="flex items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{t.label}</div>
                <p className="text-xs text-dim">{t.summary}</p>
              </div>
              <Switch
                checked={enabledBuiltinToolIds.includes(t.id)}
                onChange={() => onToggleBuiltinTool(t.id)}
                label={t.label}
              />
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Your HTTP tools"
        description="Let the model call a web API. You approve every call before it runs."
      >
        {customTools.length > 0 && (
          <div className="mb-5 divide-y divide-line/60">
            {customTools.map((t) => (
              <div key={t.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{t.name}</div>
                  <p className="truncate font-mono text-xs text-dim" title={t.url_template}>
                    {t.http_method} {t.url_template}
                  </p>
                </div>
                <DeleteButton
                  label={`Delete ${t.name}`}
                  onDelete={() => void onDeleteCustomTool(t.id)}
                />
                <Switch
                  checked={t.enabled}
                  onChange={() => void onToggleCustomTool(t)}
                  label={t.name}
                />
              </div>
            ))}
          </div>
        )}

        <details open={customTools.length === 0} className="rounded-lg border border-line">
          <summary className="rounded-lg px-4 py-2.5 text-sm font-semibold">Add a tool</summary>
          <div className="space-y-5 px-4 pt-1 pb-4">
            {toolError && <Notice tone="bad">{toolError}</Notice>}
            <div className="grid gap-5 @xl:grid-cols-2">
              <Field label="Name" htmlFor="tool-name">
                <input
                  id="tool-name"
                  type="text"
                  value={toolName}
                  onChange={(e) => setToolName(e.target.value)}
                  placeholder="search_docs"
                  className={`${inputClass} h-9`}
                />
              </Field>
              <Field label="Description" htmlFor="tool-desc">
                <input
                  id="tool-desc"
                  type="text"
                  value={toolDesc}
                  onChange={(e) => setToolDesc(e.target.value)}
                  placeholder="Tells the model when to use it"
                  className={`${inputClass} h-9`}
                />
              </Field>
            </div>
            <div className="grid gap-5 @xl:grid-cols-[8rem_1fr]">
              <Field label="Method" htmlFor="tool-method">
                <SelectMenu
                  id="tool-method"
                  value={toolMethod}
                  options={METHOD_OPTIONS}
                  onChange={(v) => setToolMethod(v as "GET" | "POST" | "PUT" | "DELETE")}
                />
              </Field>
              <Field
                label="URL"
                htmlFor="tool-url"
                hint={
                  <>
                    Put inputs in double braces, like <code>{"{{query}}"}</code>.
                  </>
                }
              >
                <input
                  id="tool-url"
                  type="text"
                  spellCheck={false}
                  value={toolUrl}
                  onChange={(e) => setToolUrl(e.target.value)}
                  placeholder="https://api.example.com/search?q={{query}}"
                  className={`${inputClass} h-9 font-mono`}
                />
              </Field>
            </div>
            <Field label="Inputs (JSON schema)" htmlFor="tool-params">
              <textarea
                id="tool-params"
                rows={3}
                spellCheck={false}
                value={toolParamsText}
                onChange={(e) => setToolParamsText(e.target.value)}
                className={`${inputClass} py-2 font-mono text-xs`}
              />
            </Field>
            <Field
              label="Access token"
              htmlFor="tool-token"
              hint="Optional. Sent as a Bearer token and stored unencrypted on this computer."
            >
              <input
                id="tool-token"
                type="password"
                autoComplete="off"
                value={toolToken}
                onChange={(e) => setToolToken(e.target.value)}
                className={`${inputClass} h-9 font-mono`}
              />
            </Field>
            <Button
              variant="primary"
              disabled={addingTool || !toolName.trim() || !toolUrl.trim()}
              onClick={() => void handleAddCustomTool()}
            >
              {addingTool ? "Adding" : "Add tool"}
            </Button>
          </div>
        </details>
      </Section>
    </Split>
  );
}
