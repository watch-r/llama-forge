import { useState } from "react";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { Persona } from "../db/personas";
import { parseModelBadges, RouterModel } from "../lib/modelsApi";
import { Button, Dot, DotTone, IconButton, Notice, Popover, SearchInput } from "./ui";

export function modelTone(status: RouterModel["status"] | undefined): DotTone {
  return status === "loaded" ? "ok" : status === "loading" ? "hot" : "off";
}

export function shortModelName(id: string): string {
  return (id.split(/[/\\]/).pop() || id).replace(/\.gguf$/i, "");
}

const STATUS_TEXT: Record<RouterModel["status"], string> = {
  loaded: "Loaded",
  loading: "Loading",
  unloaded: "Not loaded",
  unknown: "Status unknown",
};

type ModelPickerProps = {
  models: RouterModel[];
  personas: Persona[];
  activePersonaId: string | null;
  activeModelId: string | null;
  serverRunning: boolean;
  onSelect: (modelId: string) => void;
  onSelectPersona: (persona: Persona) => void;
  onRefresh: () => void;
  onLoadModel: (modelId: string) => Promise<void>;
  onUnloadModel: (modelId: string) => Promise<void>;
};

export function ModelPicker(props: ModelPickerProps) {
  const persona = props.personas.find((p) => p.id === props.activePersonaId);
  const model = props.models.find((m) => m.id === props.activeModelId);
  const modelName = props.activeModelId
    ? shortModelName(props.activeModelId)
    : props.serverRunning
      ? "Choose a model"
      : "No model";

  return (
    <Popover
      title="Choose a model or persona"
      side="bottom"
      width="w-[26rem]"
      onOpen={() => props.serverRunning && props.onRefresh()}
      trigger={
        <>
          <Dot tone={modelTone(model?.status)} />
          <span className="truncate font-semibold">
            {persona ? persona.name : modelName}
          </span>
          {persona && (
            <span className="hidden truncate text-dim md:inline">{modelName}</span>
          )}
          <ChevronDown size={14} aria-hidden className="shrink-0 text-dim" />
        </>
      }
    >
      {(close) => <PickerPanel {...props} close={close} />}
    </Popover>
  );
}

function PickerPanel({
  models,
  personas,
  activePersonaId,
  activeModelId,
  serverRunning,
  onSelect,
  onSelectPersona,
  onRefresh,
  onLoadModel,
  onUnloadModel,
  close,
}: ModelPickerProps & { close: () => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<{ id: string; unloading: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const shownModels = models.filter((m) => m.id.toLowerCase().includes(q));
  const shownPersonas = personas.filter((p) =>
    `${p.name} ${p.description} ${p.model_path}`.toLowerCase().includes(q),
  );

  const toggleLoad = async (model: RouterModel) => {
    const unloading = model.status === "loaded";
    setBusy({ id: model.id, unloading });
    setError(null);
    try {
      await (unloading ? onUnloadModel(model.id) : onLoadModel(model.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-1 p-2">
        <div className="flex-1">
          <SearchInput value={query} onChange={setQuery} label="Search models and personas" />
        </div>
        <IconButton
          icon={RefreshCw}
          label="Refresh model list"
          disabled={!serverRunning}
          onClick={onRefresh}
        />
      </div>
      {error && (
        <div className="px-2 pb-2">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}

      <div className="max-h-[min(26rem,60vh)] space-y-3 overflow-y-auto px-2 pb-2">
        {shownPersonas.length > 0 && (
          <div>
            <h3 className="px-2 py-1 text-xs text-dim">Personas</h3>
            {shownPersonas.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelectPersona(p);
                  close();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raised"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-dim">
                    {p.model_path ? shortModelName(p.model_path) : p.description}
                  </span>
                </span>
                {p.id === activePersonaId && (
                  <Check size={16} className="shrink-0 text-straw-ink" aria-label="Active" />
                )}
              </button>
            ))}
          </div>
        )}

        <div>
          <h3 className="px-2 py-1 text-xs text-dim">Models</h3>
          {shownModels.length === 0 && (
            <p className="px-2 py-2 text-sm text-dim">
              {!serverRunning
                ? "Start the server to see your models."
                : models.length === 0
                  ? "The server found no models. Check the models folder in Settings."
                  : "No model matches your search."}
            </p>
          )}
          {shownModels.map((m) => {
            const badges = parseModelBadges(m.id);
            const isBusy = busy?.id === m.id;
            const loading = m.status === "loading" || (isBusy && !busy.unloading);
            return (
              <div
                key={m.id}
                className="flex items-center gap-1 rounded-md pr-1.5 hover:bg-raised"
              >
                <button
                  type="button"
                  title={m.id}
                  onClick={() => {
                    onSelect(m.id);
                    close();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left"
                >
                  <Dot tone={loading ? "hot" : modelTone(m.status)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{shortModelName(m.id)}</span>
                    <span className="flex gap-2.5 text-xs text-dim">
                      <span>{loading ? "Loading" : STATUS_TEXT[m.status]}</span>
                      {badges.params && <span>{badges.params}</span>}
                      {badges.quant && <span>{badges.quant}</span>}
                    </span>
                  </span>
                  {m.id === activeModelId && !activePersonaId && (
                    <Check size={16} className="shrink-0 text-straw-ink" aria-label="Active" />
                  )}
                </button>
                <Button
                  className="h-7"
                  disabled={isBusy || loading}
                  onClick={() => void toggleLoad(m)}
                >
                  {isBusy && busy.unloading
                    ? "Unloading"
                    : loading
                      ? "Loading"
                      : m.status === "loaded"
                        ? "Unload"
                        : "Load"}
                </Button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
