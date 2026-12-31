import { useEffect, useMemo, useState } from "react";
import {
  computeServerConfigHash,
  isRouterMode,
  ParamValues,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { Persona, PersonaInput } from "../db/personas";
import { parseModelBadges, RouterModel } from "../lib/modelsApi";
import { SamplingControlsGrid } from "./SamplingControlsGrid";
import { SelectMenu } from "./SelectMenu";

type PersonaManagerProps = {
  personas: Persona[];
  activePersonaId: string | null;
  models: RouterModel[];
  serverRunning: boolean;
  runningConfigHash: string | null;
  runningServerFlags: ParamValues | null;
  currentModelPath: string;
  currentSystemPrompt: string;
  currentServerFlags: ParamValues;
  currentSamplerParams: ParamValues;
  error: string | null;
  onActivate: (persona: Persona) => void;
  onCreate: (input: PersonaInput) => Promise<Persona>;
  onUpdate: (id: string, input: PersonaInput) => Promise<void>;
  onDuplicate: (persona: Persona) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onCloneFromCurrent: () => Promise<void>;
};

type DraftState = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  description: string;
  model_path: string;
  system_prompt: string;
  server_flags: ParamValues;
  sampler_params: ParamValues;
};

function formatModelBadge(modelPath: string): string {
  const base = modelPath.trim().split(/[/\\]/).pop()?.replace(/\.gguf$/i, "") ?? "";
  if (!base) return "No model";
  const badges = parseModelBadges(base);
  const shortName = base.split(/[-_]/).slice(0, 2).join(" ");
  if (badges.params) return `${shortName} · ${badges.params}`;
  return base.length > 26 ? `${base.slice(0, 24)}…` : base;
}

export function PersonaManager({
  personas,
  activePersonaId,
  models,
  serverRunning,
  runningConfigHash,
  runningServerFlags,
  currentModelPath,
  currentSystemPrompt,
  currentServerFlags,
  currentSamplerParams,
  error,
  onActivate,
  onCreate,
  onUpdate,
  onDuplicate,
  onDelete,
  onCloneFromCurrent,
}: PersonaManagerProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    activePersonaId ?? personas[0]?.id ?? null,
  );
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [useCustomModelPath, setUseCustomModelPath] = useState(false);

  // Keep draft synced when selecting a persona
  useEffect(() => {
    if (draft?.mode === "create") return;
    const targetId = selectedId ?? activePersonaId ?? personas[0]?.id ?? null;
    if (!targetId) {
      setDraft(null);
      return;
    }
    const found = personas.find((p) => p.id === targetId);
    if (found) {
      setSelectedId(found.id);
      setDraft({
        mode: "edit",
        id: found.id,
        name: found.name,
        description: found.description,
        model_path: found.model_path,
        system_prompt: found.system_prompt,
        server_flags: { ...found.server_flags },
        sampler_params: { ...found.sampler_params },
      });
    } else if (personas.length > 0) {
      setSelectedId(personas[0].id);
    } else {
      setSelectedId(null);
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, personas]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return personas;
    return personas.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.model_path.toLowerCase().includes(q),
    );
  }, [personas, search]);

  const openNew = () => {
    setDraft({
      mode: "create",
      name: "",
      description: "",
      model_path: currentModelPath,
      system_prompt: currentSystemPrompt,
      server_flags: { ...currentServerFlags },
      sampler_params: { ...currentSamplerParams },
    });
  };

  const handleSave = async () => {
    if (!draft || !draft.name.trim()) return;
    setSaving(true);
    try {
      const input: PersonaInput = {
        name: draft.name,
        description: draft.description,
        model_path: draft.model_path,
        system_prompt: draft.system_prompt,
        server_flags: draft.server_flags,
        sampler_params: draft.sampler_params,
      };
      if (draft.mode === "create") {
        const created = await onCreate(input);
        setSelectedId(created.id);
        setDraft({
          mode: "edit",
          id: created.id,
          name: created.name,
          description: created.description,
          model_path: created.model_path,
          system_prompt: created.system_prompt,
          server_flags: { ...created.server_flags },
          sampler_params: { ...created.sampler_params },
        });
      } else if (draft.id) {
        await onUpdate(draft.id, input);
      }
      setSavedBanner(true);
      window.setTimeout(() => setSavedBanner(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const selectedPersona = draft?.id
    ? personas.find((p) => p.id === draft.id) ?? null
    : null;
  const isDraftActive = Boolean(draft?.id && draft.id === activePersonaId);
  const draftHash = draft
    ? computeServerConfigHash(draft.model_path, draft.server_flags)
    : null;
  const requiresRestart =
    Boolean(serverRunning && runningConfigHash && draftHash && draftHash !== runningConfigHash);

  const serverDiffs = useMemo(() => {
    if (!draft) return [];
    const baseline = runningServerFlags ?? currentServerFlags;
    return SERVER_STARTUP_PARAMS.filter((def) => {
      const a = String(draft.server_flags[def.key] ?? def.defaultValue);
      const b = String(baseline[def.key] ?? def.defaultValue);
      return a !== b;
    }).map((def) => ({
      def,
      personaVal: String(draft.server_flags[def.key] ?? def.defaultValue),
      activeVal: String(baseline[def.key] ?? def.defaultValue),
    }));
  }, [draft, runningServerFlags, currentServerFlags]);

  const systemChars = draft?.system_prompt.length ?? 0;
  const estSystemTokens = systemChars > 0 ? Math.ceil(systemChars / 4) : 0;

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Rail */}
      <aside className="w-80 shrink-0 h-full border-r border-white/10 bg-[#0c0e12] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3.5 border-b border-white/10 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Personas ({personas.length})
            </span>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search personas..."
            className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400/50 focus:outline-none"
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openNew}
              className="flex-1 rounded-lg bg-emerald-500/90 border border-emerald-400/30 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer transition-all active:scale-[0.97]"
            >
              + New Persona
            </button>
            <button
              type="button"
              onClick={() => void onCloneFromCurrent()}
              className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.11] cursor-pointer transition-all active:scale-[0.97] shrink-0"
            >
              Clone Current
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
          {filtered.length === 0 ? (
            <p className="text-xs text-zinc-500 px-2 py-4 text-center">
              {personas.length === 0
                ? "No personas yet. Click + New Persona or Clone Current."
                : "No personas match your search."}
            </p>
          ) : (
            filtered.map((persona) => {
              const isSelected =
                draft?.mode === "edit" && draft.id === persona.id;
              const isActive = persona.id === activePersonaId;
              return (
                <div
                  key={persona.id}
                  onClick={() => setSelectedId(persona.id)}
                  className={`group rounded-xl p-3 border cursor-pointer transition-all ${
                    isSelected
                      ? "bg-white/[0.08] border-white/15 shadow-sm"
                      : "bg-white/[0.02] border-transparent hover:bg-white/[0.05] hover:border-white/[0.07]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            isActive ? "bg-emerald-400" : "bg-zinc-600"
                          }`}
                          title={isActive ? "Active Persona" : "Inactive"}
                        />
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {persona.name}
                        </span>
                      </div>
                      {persona.description && (
                        <p className="text-[11px] text-zinc-400 truncate mt-0.5 pl-3.5">
                          {persona.description}
                        </p>
                      )}
                      <div className="mt-1.5 pl-3.5 flex items-center gap-1.5">
                        <span className="inline-block rounded bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 text-[10px] font-mono text-sky-300 truncate max-w-full">
                          {formatModelBadge(persona.model_path)}
                        </span>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void onDuplicate(persona)}
                        title="Duplicate persona"
                        className="rounded-md border border-white/10 bg-black/40 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10 cursor-pointer"
                      >
                        Dup
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDelete(persona.id)}
                        title="Delete persona"
                        className="rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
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
      <section className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-5">
          {error && (
            <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-2.5 text-xs font-mono text-rose-200 break-words">
              {error}
            </p>
          )}

          {!draft ? (
            <div className="min-h-[380px] flex flex-col items-center justify-center text-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-8">
              <p className="text-sm font-medium text-zinc-200">
                Select a Persona or create a new one
              </p>
              <p className="text-xs text-zinc-500 max-w-sm">
                Personas bundle a model, system prompt, Group B sampling
                overrides, and locked Group A server flags.
              </p>
            </div>
          ) : (
            <>
              {/* Editor Header Bar */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[200px] flex items-center gap-3">
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                    placeholder="Persona name..."
                    className="flex-1 min-w-0 bg-transparent text-lg font-semibold text-zinc-50 placeholder:text-zinc-600 focus:outline-none border-b border-transparent focus:border-emerald-400/50 pb-0.5"
                  />
                  {isDraftActive && (
                    <span className="shrink-0 rounded-full border border-emerald-400/25 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      Active
                    </span>
                  )}
                  {requiresRestart && (
                    <span className="shrink-0 rounded-full border border-amber-400/25 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                      Requires Restart
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        model_path: currentModelPath,
                        system_prompt: currentSystemPrompt,
                        server_flags: { ...currentServerFlags },
                        sampler_params: { ...currentSamplerParams },
                      })
                    }
                    className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.1] cursor-pointer transition-colors"
                  >
                    Capture Live Settings
                  </button>
                  <button
                    type="button"
                    disabled={saving || !draft.name.trim()}
                    onClick={() => void handleSave()}
                    className="rounded-full bg-[#7fdcb4] px-4 py-1.5 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer transition-all active:scale-[0.97]"
                  >
                    {saving ? "Saving..." : savedBanner ? "Saved ✓" : "Save"}
                  </button>
                  {selectedPersona && (
                    <button
                      type="button"
                      onClick={() => onActivate(selectedPersona)}
                      className="rounded-lg border border-white/15 bg-white/[0.1] px-3.5 py-1.5 text-xs font-semibold text-zinc-50 hover:bg-white/[0.16] cursor-pointer transition-all active:scale-[0.97]"
                    >
                      Activate Persona
                    </button>
                  )}
                </div>
              </div>

              {/* 1. Identity & Prompt */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-4">
                <div className="border-b border-white/[0.08] pb-2.5">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Identity & Prompt
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Persona metadata, target model ID, and system instruction.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                      placeholder="Concise coding assistant"
                      className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
                    />
                  </label>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-300">
                        Model ID / Path
                      </span>
                      {models.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setUseCustomModelPath((v) => !v)}
                          className="text-[11px] text-[#7fdcb4] hover:text-[#9bf8cf] cursor-pointer"
                        >
                          {useCustomModelPath ? "Use model list" : "Custom path"}
                        </button>
                      )}
                    </div>
                    {models.length > 0 && !useCustomModelPath ? (
                      <SelectMenu
                        value={draft.model_path}
                        placeholder="Select a model..."
                        options={
                          draft.model_path &&
                          !models.some((m) => m.id === draft.model_path)
                            ? [
                                {
                                  label: `${draft.model_path} (saved)`,
                                  value: draft.model_path,
                                },
                                ...models.map((m) => ({
                                  label: m.id,
                                  value: m.id,
                                })),
                              ]
                            : models.map((m) => ({
                                label: m.id,
                                value: m.id,
                              }))
                        }
                        onChange={(val) =>
                          setDraft({ ...draft, model_path: val })
                        }
                      />
                    ) : (
                      <input
                        type="text"
                        value={draft.model_path}
                        onChange={(e) =>
                          setDraft({ ...draft, model_path: e.target.value })
                        }
                        placeholder="/path/to/model.gguf or model ID"
                        className="w-full h-9 rounded-lg border border-white/15 bg-[#0d1015] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="persona-system-prompt"
                      className="text-xs font-medium text-zinc-300"
                    >
                      System Prompt
                    </label>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {systemChars.toLocaleString()} chars · ~
                      {estSystemTokens.toLocaleString()} tok
                    </span>
                  </div>
                  <textarea
                    id="persona-system-prompt"
                    rows={7}
                    value={draft.system_prompt}
                    onChange={(e) =>
                      setDraft({ ...draft, system_prompt: e.target.value })
                    }
                    placeholder="You are a helpful, concise assistant."
                    className="w-full rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-xs font-mono leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
                  />
                </div>
              </section>

              {/* 2. Sampling Overrides (Group B) */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-4">
                <div className="border-b border-white/[0.08] pb-2.5">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Sampling Overrides (Group B)
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Applied live on every chat request without restarting
                    llama-server.
                  </p>
                </div>
                <SamplingControlsGrid
                  values={draft.sampler_params}
                  onChange={(key, value) =>
                    setDraft({
                      ...draft,
                      sampler_params: {
                        ...draft.sampler_params,
                        [key]: value,
                      },
                    })
                  }
                />
              </section>

              {/* 3. Server Profile Overrides (Group A) diff summary */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Server Profile Overrides (Group A)
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Read-only diff against the{" "}
                      {runningServerFlags
                        ? "currently running llama-server"
                        : "current Server Settings"}
                      .
                      {isRouterMode(draft.server_flags)
                        ? " Router mode swaps model weights without restart."
                        : " Non-router mode restarts when model or flags differ."}
                    </p>
                  </div>
                </div>

                {serverDiffs.length === 0 ? (
                  <p className="text-xs text-emerald-300/90 bg-emerald-500/10 border border-emerald-400/20 rounded-xl px-3.5 py-2.5">
                    Matches the active Group A server profile — activating this
                    Persona will not require a server restart for flags.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-amber-400/20 bg-amber-500/[0.06] overflow-hidden">
                    {serverDiffs.map(({ def, personaVal, activeVal }) => (
                      <div
                        key={def.key}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <code className="font-mono text-amber-200">
                            {def.flag}
                          </code>
                          <span className="text-zinc-400">{def.label}</span>
                        </div>
                        <div className="font-mono text-[11px] flex items-center gap-2">
                          <span className="text-zinc-500 line-through">
                            {activeVal || "(empty)"}
                          </span>
                          <span className="text-zinc-600">→</span>
                          <span className="text-amber-300 font-medium">
                            {personaVal || "(empty)"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
