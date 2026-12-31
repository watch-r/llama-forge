import { useEffect, useMemo, useState } from "react";
import { CopyPlus, Plus } from "lucide-react";
import {
  computeServerConfigHash,
  isRouterMode,
  ParamValues,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { Persona, PersonaInput } from "../db/personas";
import { RouterModel } from "../lib/modelsApi";
import { shortModelName } from "./ModelPicker";
import { SamplingControlsGrid } from "./SamplingControlsGrid";
import { SelectMenu } from "./SelectMenu";
import {
  Button,
  DeleteButton,
  EmptyState,
  Field,
  IconButton,
  inputClass,
  ListItem,
  Notice,
  RowActions,
  Section,
  Split,
} from "./ui";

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

  const openPersona = (persona: Persona) => {
    setSelectedId(persona.id);
    setDraft({
      mode: "edit",
      id: persona.id,
      name: persona.name,
      description: persona.description,
      model_path: persona.model_path,
      system_prompt: persona.system_prompt,
      server_flags: { ...persona.server_flags },
      sampler_params: { ...persona.sampler_params },
    });
  };

  // Keep the draft in step with saved personas, but never replace a new one being written
  useEffect(() => {
    if (draft?.mode === "create") return;
    const target = personas.find((p) => p.id === selectedId) ?? personas[0];
    if (target) openPersona(target);
    else setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personas]);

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
        openPersona(created);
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

  const systemTokens = Math.ceil((draft?.system_prompt.length ?? 0) / 4);

  const cancelNew = () => {
    if (personas[0]) openPersona(personas.find((p) => p.id === selectedId) ?? personas[0]);
    else setDraft(null);
  };

  return (
    <Split
      title="Personas"
      search={search}
      onSearch={setSearch}
      actions={
        <Button icon={Plus} className="w-full" onClick={openNew}>
          New persona
        </Button>
      }
      list={
        filtered.length === 0 ? (
          <p className="px-2 text-sm text-dim">
            {personas.length === 0
              ? "Your personas will be listed here."
              : "No persona matches your search."}
          </p>
        ) : (
          filtered.map((p) => (
            <ListItem
              key={p.id}
              title={p.name}
              subtitle={
                p.id === activePersonaId
                  ? "In use"
                  : p.description || shortModelName(p.model_path)
              }
              selected={draft?.mode === "edit" && draft.id === p.id}
              onSelect={() => openPersona(p)}
              trailing={
                <RowActions>
                  <IconButton
                    icon={CopyPlus}
                    label={`Duplicate ${p.name}`}
                    onClick={() => void onDuplicate(p)}
                  />
                  <DeleteButton
                    label={`Delete ${p.name}`}
                    onDelete={() => void onDelete(p.id)}
                  />
                </RowActions>
              }
            />
          ))
        )
      }
    >
      {error && <Notice tone="bad">{error}</Notice>}

      {!draft ? (
        <EmptyState
          title="Save a setup you can switch to"
          action={
            <>
              <Button variant="primary" onClick={openNew}>
                New persona
              </Button>
              <Button onClick={() => void onCloneFromCurrent()}>Save current setup</Button>
            </>
          }
        >
          A persona keeps a model, its instructions and its answer style together, so you can
          change all three in one step.
        </EmptyState>
      ) : (
        <>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Persona name"
                value={draft.name}
                autoFocus={draft.mode === "create"}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Name this persona"
                className="min-w-0 flex-1 basis-56 rounded-md border border-transparent bg-transparent px-2 py-1 -ml-2 text-xl font-semibold hover:border-line focus:border-straw-ink focus:outline-none"
              />
              {draft.mode === "create" && (
                <Button variant="ghost" onClick={cancelNew}>
                  Cancel
                </Button>
              )}
              <Button
                variant={selectedPersona ? "secondary" : "primary"}
                disabled={saving || !draft.name.trim()}
                onClick={() => void handleSave()}
              >
                {saving ? "Saving" : savedBanner ? "Saved" : "Save"}
              </Button>
              {selectedPersona && (
                <Button variant="primary" onClick={() => onActivate(selectedPersona)}>
                  {isDraftActive ? "Apply again" : "Use persona"}
                </Button>
              )}
            </div>
            {requiresRestart && (
              <Notice tone="warn">
                Using this persona needs a server restart, because its startup settings differ
                from the running server.
              </Notice>
            )}
          </div>

          <Section
            title="Model and instructions"
            action={
              <Button
                onClick={() =>
                  setDraft({
                    ...draft,
                    model_path: currentModelPath,
                    system_prompt: currentSystemPrompt,
                    server_flags: { ...currentServerFlags },
                    sampler_params: { ...currentSamplerParams },
                  })
                }
              >
                Copy current setup
              </Button>
            }
          >
            <div className="space-y-5">
              <div className="grid gap-5 @xl:grid-cols-2">
                <Field label="Description" htmlFor="persona-description">
                  <input
                    id="persona-description"
                    type="text"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    placeholder="What it is good at"
                    className={`${inputClass} h-9`}
                  />
                </Field>
                <Field
                  label="Model"
                  htmlFor="persona-model"
                  aside={
                    models.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setUseCustomModelPath((v) => !v)}
                        className="rounded text-xs text-straw-ink underline underline-offset-2"
                      >
                        {useCustomModelPath ? "Pick from list" : "Type a path"}
                      </button>
                    )
                  }
                >
                  {models.length > 0 && !useCustomModelPath ? (
                    <SelectMenu
                      id="persona-model"
                      value={draft.model_path}
                      placeholder="Choose a model"
                      options={[
                        ...(draft.model_path && !models.some((m) => m.id === draft.model_path)
                          ? [{ label: `${draft.model_path} (saved)`, value: draft.model_path }]
                          : []),
                        ...models.map((m) => ({ label: m.id, value: m.id })),
                      ]}
                      onChange={(v) => setDraft({ ...draft, model_path: v })}
                    />
                  ) : (
                    <input
                      id="persona-model"
                      type="text"
                      spellCheck={false}
                      value={draft.model_path}
                      onChange={(e) => setDraft({ ...draft, model_path: e.target.value })}
                      placeholder="Model name or /path/to/model.gguf"
                      className={`${inputClass} h-9 font-mono`}
                    />
                  )}
                </Field>
              </div>
              <Field
                label="Instructions"
                htmlFor="persona-system-prompt"
                hint="Sent to the model before every chat (the system prompt)."
                aside={
                  <span className="text-xs text-dim">
                    about {systemTokens.toLocaleString()} tokens
                  </span>
                }
              >
                <textarea
                  id="persona-system-prompt"
                  rows={8}
                  value={draft.system_prompt}
                  onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })}
                  placeholder="You are a helpful, concise assistant."
                  className={`${inputClass} py-2 leading-relaxed`}
                />
              </Field>
            </div>
          </Section>

          <Section
            title="Answer style"
            description="Used instead of the defaults in Settings while this persona is active."
          >
            <SamplingControlsGrid
              idPrefix="persona-sampler"
              values={draft.sampler_params}
              onChange={(key, value) =>
                setDraft({
                  ...draft,
                  sampler_params: { ...draft.sampler_params, [key]: value },
                })
              }
            />
          </Section>

          <Section
            title="Startup settings"
            description={`Saved with this persona and compared with the ${
              runningServerFlags ? "running server" : "current settings"
            }. ${
              isRouterMode(draft.server_flags)
                ? "Changing only the model never needs a restart."
                : "Changing the model or any of these needs a restart."
            }`}
          >
            {serverDiffs.length === 0 ? (
              <p className="text-sm text-dim">No differences.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-dim">
                    <tr>
                      <th className="py-1.5 pr-4 font-normal">Setting</th>
                      <th className="py-1.5 pr-4 font-normal">Now</th>
                      <th className="py-1.5 font-normal">With this persona</th>
                    </tr>
                  </thead>
                  <tbody>
                    {serverDiffs.map(({ def, personaVal, activeVal }) => (
                      <tr key={def.key} className="border-t border-line/60">
                        <td className="py-1.5 pr-4">{def.label}</td>
                        <td className="py-1.5 pr-4 font-mono break-all text-dim">
                          {activeVal || "(empty)"}
                        </td>
                        <td className="py-1.5 font-mono break-all">{personaVal || "(empty)"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </Split>
  );
}
