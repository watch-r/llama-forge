import { useEffect, useMemo, useRef, useState } from "react";
import { Persona } from "../db/personas";
import { parseModelBadges, RouterModel } from "../lib/modelsApi";

type ModelSelectorPopoverProps = {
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

function statusDotClass(status: RouterModel["status"]): string {
  switch (status) {
    case "loaded":
      return "bg-[#7fdcb4] shadow-[0_0_8px_rgba(127,220,180,0.65)]";
    case "loading":
      return "bg-amber-300 animate-pulse";
    case "unloaded":
      return "bg-zinc-500";
    default:
      return "bg-zinc-600";
  }
}

export function ModelSelectorPopover({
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
}: ModelSelectorPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busyAction, setBusyAction] = useState<{
    id: string;
    action: "load" | "unload";
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    onRefresh();
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) => m.id.toLowerCase().includes(q));
  }, [models, query]);

  const filteredPersonas = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return personas;
    return personas.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.model_path.toLowerCase().includes(q),
    );
  }, [personas, query]);

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) ?? null,
    [personas, activePersonaId],
  );

  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId) ?? null,
    [models, activeModelId],
  );

  const activeLabel = activePersona
    ? activePersona.name
    : activeModelId
      ? activeModelId.split(/[/\\]/).pop() || activeModelId
      : serverRunning
        ? "Select model"
        : "No model";

  const handleLoadToggle = async (model: RouterModel) => {
    const isLoaded = model.status === "loaded";
    setBusyAction({ id: model.id, action: isLoaded ? "unload" : "load" });
    setActionError(null);
    try {
      if (isLoaded) {
        await onUnloadModel(model.id);
      } else {
        await onLoadModel(model.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setActionError(null);
        }}
        disabled={!serverRunning}
        title={activeModelId ?? "Select a model from /models"}
        className="inline-flex items-center gap-2 rounded-full border border-[#3b4250]/80 bg-[#242a36] px-3 h-8 text-xs text-zinc-100 hover:bg-[#2d3442] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all active:scale-[0.97] max-w-56 shrink-0"
      >
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass(
            activeModel?.status ?? "unknown",
          )}`}
        />
        <span className="truncate font-mono">{activeLabel}</span>
      </button>

      {open && (
        <div className="glass-popover animate-popover-in absolute bottom-full left-0 mb-2 z-50 w-96 rounded-2xl p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models..."
              autoFocus
              className="flex-1 h-9 rounded-full border border-[#3b4250] bg-[#101318] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#7fdcb4] focus:outline-none"
            />
            <button
              type="button"
              onClick={onRefresh}
              className="h-9 rounded-full border border-[#3b4250] bg-[#242a36] px-3 text-[11px] font-medium text-zinc-200 hover:bg-[#2d3442] cursor-pointer transition-colors"
              title="Refresh /models status"
            >
              Refresh
            </button>
          </div>

          {actionError && (
            <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-mono text-rose-200 break-words">
              {actionError}
            </p>
          )}

          <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
            {filteredPersonas.length > 0 && (
              <div className="space-y-1">
                <div className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[#7fdcb4]/80">
                  Personas (Custom Models)
                </div>
                {filteredPersonas.map((persona) => {
                  const isActive = persona.id === activePersonaId;
                  const baseModel =
                    persona.model_path.split(/[/\\]/).pop()?.replace(/\.gguf$/i, "") ||
                    "No model";
                  return (
                    <button
                      key={persona.id}
                      type="button"
                      onClick={() => {
                        onSelectPersona(persona);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 py-2 px-2.5 rounded-xl text-left cursor-pointer transition-colors border ${
                        isActive
                          ? "bg-[#00513b]/60 border-[#7fdcb4]/35 text-[#e9fff5]"
                          : "bg-transparent border-transparent hover:bg-[#242a36]/70 text-zinc-100"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              isActive ? "bg-[#7fdcb4]" : "bg-sky-400/70"
                            }`}
                          />
                          <span className="text-xs font-semibold truncate">
                            {persona.name}
                          </span>
                        </div>
                        <div className="pl-4 text-[10px] font-mono text-zinc-400 truncate">
                          {baseModel}
                          {persona.description ? ` · ${persona.description}` : ""}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-[#1c212b] border border-white/10 px-2 py-0.5 text-[10px] text-[#9bf8cf]">
                        Persona
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="space-y-1">
              {filteredPersonas.length > 0 && (
                <div className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Base Models
                </div>
              )}
              {filtered.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-500">
                  {models.length === 0
                    ? "No models returned by /models."
                    : "No matching models."}
                </p>
              ) : (
                filtered.map((model) => {
                const isSelected = model.id === activeModelId;
                const badges = parseModelBadges(model.id);
                const isBusy = busyAction?.id === model.id;
                const isLoaded = model.status === "loaded";
                const isLoading =
                  model.status === "loading" ||
                  (isBusy && busyAction.action === "load");
                const isUnloading = isBusy && busyAction.action === "unload";

                return (
                  <div
                    key={model.id}
                    className={`flex items-center gap-2 py-2 px-2.5 rounded-xl transition-colors border ${
                      isSelected
                        ? "bg-[#263442]/80 border-[#7fdcb4]/30"
                        : "bg-transparent border-transparent hover:bg-[#242a36]/70"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(model.id);
                        setOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer space-y-1"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass(
                            isLoading ? "loading" : model.status,
                          )}`}
                          title={model.status}
                        />
                        <span className="truncate font-mono text-xs text-zinc-100">
                          {model.id}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 pl-4 flex-wrap">
                        <span
                          className={`text-[10px] font-medium capitalize ${
                            isLoaded
                              ? "text-[#7fdcb4]"
                              : isLoading
                                ? "text-amber-300"
                                : "text-zinc-500"
                          }`}
                        >
                          {isLoading ? "loading" : model.status}
                        </span>
                        {badges.params && (
                          <span className="rounded-full bg-[#1c212b] border border-[#3b4250]/80 px-1.5 py-0.5 text-[10px] font-mono text-sky-300">
                            {badges.params}
                          </span>
                        )}
                        {badges.quant && (
                          <span className="rounded-full bg-[#1c212b] border border-[#3b4250]/80 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                            {badges.quant}
                          </span>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || isLoading}
                      onClick={() => void handleLoadToggle(model)}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer transition-all active:scale-[0.96] disabled:opacity-50 disabled:cursor-wait ${
                        isLoaded
                          ? "bg-rose-500/15 border border-rose-400/30 text-rose-200 hover:bg-rose-500/25"
                          : isLoading
                            ? "bg-amber-500/15 border border-amber-400/30 text-amber-200"
                            : "bg-[#00513b] border border-[#7fdcb4]/35 text-[#9bf8cf] hover:bg-[#00694d]"
                      }`}
                    >
                      {isUnloading
                        ? "Unloading..."
                        : isLoading
                          ? "Loading..."
                          : isLoaded
                            ? "Unload"
                            : "Load"}
                    </button>
                  </div>
                );
              })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
