import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { CustomTool, CustomToolInput } from "../db/customTools";
import {
  parseSkillMarkdown,
  Skill,
  SkillInput,
  SkillTriggerMode,
} from "../db/skills";
import { BUILTIN_TOOLS } from "../lib/builtinTools";
import { SelectMenu } from "./SelectMenu";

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
  { label: "Slash command only (/skill)", value: "manual" },
  { label: "Always include when enabled", value: "always" },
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

  useEffect(() => {
    if (draft?.mode === "create") return;
    const targetId = selectedId ?? skills[0]?.id ?? null;
    if (!targetId) {
      setDraft(null);
      return;
    }
    const found = skills.find((s) => s.id === targetId);
    if (found) {
      setSelectedId(found.id);
      setDraft({
        mode: "edit",
        id: found.id,
        name: found.name,
        description: found.description,
        instructions: found.instructions,
        trigger_mode: found.trigger_mode,
        enabled: found.enabled,
      });
    } else if (skills.length > 0) {
      setSelectedId(skills[0].id);
    } else {
      setSelectedId(null);
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, skills]);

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
    setSelectedId(null);
    setDraft({ ...EMPTY_DRAFT });
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const parsed = parseSkillMarkdown(text);
    const created = await onCreate({ ...parsed, trigger_mode: "manual" });
    setSelectedId(created.id);
    setSavedMessage(`Imported "${created.name}" ✓`);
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
        await onCreate(input);
        // Clear the form completely after creating a new skill!
        setDraft({ ...EMPTY_DRAFT });
        setSavedMessage(`Created "${trimmedName}" — form cleared ✓`);
      } else if (draft.id) {
        await onUpdate(draft.id, input);
        setSavedMessage(`Updated "${trimmedName}" ✓`);
      }
      window.setTimeout(() => setSavedMessage(null), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustomTool = async () => {
    if (!toolName.trim() || !toolUrl.trim()) {
      setToolError("Tool name and URL template are required.");
      return;
    }
    let parameters: Record<string, unknown> = { type: "object", properties: {} };
    if (toolParamsText.trim()) {
      try {
        const parsed = JSON.parse(toolParamsText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setToolError("Parameters schema must be a JSON object.");
          return;
        }
        parameters = parsed as Record<string, unknown>;
      } catch {
        setToolError("Invalid JSON in Parameters Schema.");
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

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Rail */}
      <aside className="w-80 shrink-0 h-full border-r border-white/10 bg-[#0c0e12] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3.5 border-b border-white/10 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Skills & Tools ({skills.length})
            </span>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search skills..."
            className="w-full rounded-full border border-white/10 bg-[#101318] px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#7fdcb4] focus:outline-none"
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openNew}
              className="flex-1 rounded-full bg-[#7fdcb4] px-3 py-1.5 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] cursor-pointer transition-all active:scale-[0.97]"
            >
              + New Skill
            </button>
            <label className="rounded-full border border-[#3b4250] bg-[#242a36] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#2d3442] cursor-pointer transition-all shrink-0">
              Import .md
              <input
                type="file"
                accept=".md,.markdown,.txt"
                onChange={(e) => void handleImportFile(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
          {filtered.length === 0 ? (
            <p className="text-xs text-zinc-500 px-2 py-4 text-center">
              {skills.length === 0
                ? "No skills yet. Create one or import a SKILL.md file."
                : "No matching skills."}
            </p>
          ) : (
            filtered.map((skill) => {
              const isSelected = draft?.mode === "edit" && draft.id === skill.id;
              return (
                <div
                  key={skill.id}
                  onClick={() => {
                    setLocalError(null);
                    setSelectedId(skill.id);
                  }}
                  className={`group rounded-xl p-3 border cursor-pointer transition-all ${
                    isSelected
                      ? "bg-[#263442]/80 border-[#7fdcb4]/30 shadow-sm"
                      : "bg-white/[0.02] border-transparent hover:bg-[#1c212b]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            skill.enabled ? "bg-[#7fdcb4]" : "bg-zinc-600"
                          }`}
                        />
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {skill.name}
                        </span>
                      </div>
                      {skill.description && (
                        <p className="text-[11px] text-zinc-400 truncate mt-0.5 pl-3.5">
                          {skill.description}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void onToggleSkillEnabled(skill)}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors ${
                          skill.enabled
                            ? "border-[#7fdcb4]/35 bg-[#00513b] text-[#9bf8cf]"
                            : "border-white/10 bg-white/[0.04] text-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {skill.enabled ? "On" : "Off"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDelete(skill.id)}
                        className="opacity-0 group-hover:opacity-100 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20 cursor-pointer transition-opacity"
                      >
                        Del
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Editor Pane */}
      <section className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6 bg-[#101318]">
        <div className="max-w-4xl mx-auto space-y-5">
          {(localError || error) && (
            <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-2.5 text-xs font-mono text-rose-200 break-words">
              {localError || error}
            </p>
          )}
          {savedMessage && (
            <p className="rounded-xl border border-[#7fdcb4]/30 bg-[#00513b]/50 px-4 py-2 text-xs font-medium text-[#9bf8cf]">
              {savedMessage}
            </p>
          )}

          {/* Skill Editor */}
          {!draft ? (
            <div className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-6 text-center space-y-2">
              <p className="text-sm font-medium text-zinc-200">
                Reusable Prompt Skills
              </p>
              <p className="text-xs text-zinc-400">
                Click <span className="text-[#7fdcb4]">+ New Skill</span> or
                import a <code className="font-mono text-zinc-200">SKILL.md</code>{" "}
                file, then invoke it in chat with <code className="font-mono text-[#9bf8cf]">/</code>.
              </p>
            </div>
          ) : (
            <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Skill name (e.g. rust-reviewer)..."
                  className="flex-1 min-w-[200px] bg-transparent text-lg font-semibold text-zinc-50 placeholder:text-zinc-600 focus:outline-none border-b border-transparent focus:border-[#7fdcb4] pb-0.5"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer mr-1">
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) =>
                        setDraft({ ...draft, enabled: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-[#3b4250] bg-[#101318] accent-[#7fdcb4]"
                    />
                    <span>Active</span>
                  </label>
                  <button
                    type="button"
                    disabled={saving || !draft.name.trim()}
                    onClick={() => void handleSave()}
                    className="rounded-full bg-[#7fdcb4] px-4 py-1.5 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer transition-all active:scale-[0.97]"
                  >
                    {saving
                      ? "Saving..."
                      : draft.mode === "create"
                        ? "Create Skill"
                        : "Save Changes"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">
                    Short Description
                  </span>
                  <input
                    type="text"
                    value={draft.description}
                    onChange={(e) =>
                      setDraft({ ...draft, description: e.target.value })
                    }
                    placeholder="When this skill should be used..."
                    className="w-full h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300 block">
                    Trigger Mode (invoke with / in chat)
                  </span>
                  <SelectMenu
                    value={draft.trigger_mode}
                    options={TRIGGER_OPTIONS}
                    onChange={(val) =>
                      setDraft({
                        ...draft,
                        trigger_mode: val === "always" ? "always" : "manual",
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="skill-instructions"
                    className="text-xs font-medium text-zinc-300"
                  >
                    Instructions (Markdown)
                  </label>
                  <span className="text-[11px] font-mono text-zinc-500">
                    ~{estTokens.toLocaleString()} tok
                  </span>
                </div>
                <textarea
                  id="skill-instructions"
                  rows={8}
                  value={draft.instructions}
                  onChange={(e) =>
                    setDraft({ ...draft, instructions: e.target.value })
                  }
                  placeholder="Write reusable guidelines, checklists, or formatting rules..."
                  className="w-full rounded-xl border border-[#3b4250] bg-[#101318] px-3.5 py-2.5 text-xs font-mono leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                />
              </div>
            </section>
          )}

          {/* Direct Custom HTTP Tools */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-4">
            <div className="border-b border-white/[0.08] pb-2.5">
              <h2 className="text-sm font-semibold text-zinc-100">
                Direct Custom Tools (HTTP / API)
              </h2>
              <p className="text-xs text-zinc-400">
                Add your own tools directly without running an MCP server. Uses{" "}
                <code className="font-mono text-[#9bf8cf]">{"{{param}}"}</code>{" "}
                placeholders in the URL for GET requests. All calls require
                inline approval.
              </p>
            </div>

            {toolError && (
              <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs font-mono text-rose-200">
                {toolError}
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="Tool name (e.g. search_docs)"
                className="h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
              />
              <SelectMenu
                value={toolMethod}
                options={METHOD_OPTIONS}
                onChange={(val) =>
                  setToolMethod(val as "GET" | "POST" | "PUT" | "DELETE")
                }
              />
              <input
                type="password"
                value={toolToken}
                onChange={(e) => setToolToken(e.target.value)}
                placeholder="Bearer token (optional)"
                className="h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                value={toolDesc}
                onChange={(e) => setToolDesc(e.target.value)}
                placeholder="Short description for the model..."
                className="h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
              />
              <input
                type="text"
                value={toolUrl}
                onChange={(e) => setToolUrl(e.target.value)}
                placeholder="https://api.example.com/search?q={{query}}"
                className="h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <label className="flex-1 space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Parameters Schema (JSON)
                </span>
                <textarea
                  rows={2}
                  value={toolParamsText}
                  onChange={(e) => setToolParamsText(e.target.value)}
                  className="w-full rounded-xl border border-[#3b4250] bg-[#101318] p-2 text-[11px] font-mono text-zinc-100 focus:border-[#7fdcb4] focus:outline-none"
                />
              </label>
              <button
                type="button"
                disabled={addingTool || !toolName.trim() || !toolUrl.trim()}
                onClick={() => void handleAddCustomTool()}
                className="h-9 shrink-0 rounded-full bg-[#7fdcb4] px-4 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer"
              >
                {addingTool ? "Adding..." : "+ Add Tool"}
              </button>
            </div>

            {customTools.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                {customTools.map((tool) => (
                  <div
                    key={tool.id}
                    className="rounded-xl border border-white/[0.07] bg-[#161a22] p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <code className="text-xs font-mono text-[#9bf8cf]">
                          {tool.namespaced_name}
                        </code>
                        <span className="rounded-full bg-[#242a36] px-2 py-0.5 text-[10px] font-mono text-sky-300">
                          {tool.http_method}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                        {tool.url_template}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onToggleCustomTool(tool)}
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                          tool.enabled
                            ? "border-[#7fdcb4]/35 bg-[#00513b] text-[#9bf8cf]"
                            : "border-white/10 bg-white/[0.04] text-zinc-400"
                        }`}
                      >
                        {tool.enabled ? "On" : "Off"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteCustomTool(tool.id)}
                        className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                      >
                        Del
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Built-in Cross-Platform Tools */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-3">
            <div className="border-b border-white/[0.08] pb-2.5">
              <h2 className="text-sm font-semibold text-zinc-100">
                Built-in Local Tools
              </h2>
              <p className="text-xs text-zinc-400">
                Default to Off so small models don't call them unexpectedly —
                enable only what you need.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {BUILTIN_TOOLS.map((tool) => {
                const isOn = enabledBuiltinToolIds.includes(tool.id);
                return (
                  <div
                    key={tool.id}
                    className="rounded-xl border border-white/[0.08] bg-[#161a22] p-3 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-zinc-100">
                          {tool.label}
                        </span>
                        <code className="text-[10px] font-mono text-[#7fdcb4]">
                          {tool.id}
                        </code>
                      </div>
                      <p className="text-[11px] text-zinc-400">{tool.summary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleBuiltinTool(tool.id)}
                      className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer transition-all ${
                        isOn
                          ? "border-[#7fdcb4]/40 bg-[#00513b] text-[#9bf8cf]"
                          : "border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {isOn ? "On" : "Off"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
