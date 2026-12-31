import { useEffect, useState } from "react";
import { Check, Gauge, LoaderCircle, TriangleAlert } from "lucide-react";
import { ParamValues, SERVER_STARTUP_PARAMS } from "../config/llamaParams";
import { Device, listTuneModels, ModelFile, sameTuning, Trial, TUNED_KEYS } from "../lib/tuner";
import { Tuner } from "../lib/useTuner";
import { SelectMenu } from "./SelectMenu";
import { Button, Section } from "./ui";

export type TuneSectionProps = {
  tuner: Tuner;
  modelsDir: string;
  modelPath: string;
  activeModelId: string | null;
  serverFlags: ParamValues;
  serverRunning: boolean;
  busy: boolean;
  onStart: (model: ModelFile) => void;
  onApply: (flags: ParamValues) => void;
  onSavePersona: (model: ModelFile, flags: ParamValues) => Promise<void>;
};

const speed = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

function describe(key: string, value: unknown, devices: Device[]) {
  const text = String(value ?? "");
  if (key === "device") {
    if (text === "") return "Chosen by llama-server";
    if (text === "none") return "Processor only";
    const name = devices.find((d) => d.id === text)?.name;
    return name ? `${name} (${text})` : text;
  }
  if (key === "ctx_size") return `${Number(text).toLocaleString("en-US")} tokens`;
  const def = SERVER_STARTUP_PARAMS.find((p) => p.key === key);
  return def?.options?.find((o) => o.value === text)?.label ?? text;
}

function TrialRow({ trial, best }: { trial: Trial; best: boolean }) {
  const icon = {
    running: <LoaderCircle size={15} aria-hidden className="animate-spin text-hot" />,
    done: <Check size={15} aria-hidden className={best ? "text-ok" : "text-dim"} />,
    failed: <TriangleAlert size={15} aria-hidden className="text-dim" />,
  }[trial.status];
  return (
    <li className="flex items-start gap-2.5 py-2 text-sm">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className={`min-w-0 flex-1 break-words ${best ? "font-semibold" : ""}`}>
        {trial.label}
      </span>
      <span className="max-w-[50%] text-right break-words text-dim">
        {trial.status === "running" && "Measuring"}
        {trial.status === "failed" && trial.error}
        {trial.result && (
          <>
            <span className={best ? "font-semibold text-ok" : "text-ink"}>
              {speed(trial.result.reply_tps)} tokens/s
            </span>
            {best && " best"}
            {trial.note && `, ${trial.note}`}
          </>
        )}
      </span>
    </li>
  );
}

export function TuneSection({
  tuner,
  modelsDir,
  modelPath,
  activeModelId,
  serverFlags,
  serverRunning,
  busy,
  onStart,
  onApply,
  onSavePersona,
}: TuneSectionProps) {
  const [models, setModels] = useState<ModelFile[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [savedPersona, setSavedPersona] = useState(false);
  const { running, trials, outcome, devices } = tuner;

  useEffect(() => {
    let live = true;
    listTuneModels(modelsDir, modelPath).then(
      (found) => {
        if (!live) return;
        setModels(found);
        setListError(null);
      },
      (err) => {
        if (!live) return;
        setModels([]);
        setListError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      live = false;
    };
  }, [modelsDir, modelPath]);

  const model =
    models.find((m) => m.id === picked) ??
    models.find((m) => m.id === activeModelId) ??
    models[0];
  const best = outcome?.best;
  const before = outcome?.before;
  const applied = Boolean(best && sameTuning(best.flags, serverFlags));
  const changed = best ? TUNED_KEYS.filter((k) => String(best.flags[k]) !== String(serverFlags[k])) : [];

  const gain =
    best?.result && before?.result ? best.result.reply_tps / before.result.reply_tps : null;
  let headline = "";
  if (best?.result) {
    const now = `${speed(best.result.reply_tps)} tokens per second`;
    if (applied) headline = `These settings are in use: ${now}.`;
    else if (!before) headline = `Your current settings don't run this model. These do, at ${now}.`;
    else if (gain && gain >= 1.05)
      headline = `Replies can be ${gain >= 2 ? `${speed(gain)} times as fast` : `${Math.round((gain - 1) * 100)}% faster`}: ${now} instead of ${speed(before.result?.reply_tps ?? 0)}.`;
    else headline = `Your speed is already good, at ${now}. The model can remember more at the same speed.`;
  }

  return (
    <Section
      id="set-tune"
      title="Auto-tune"
      description="Runs a model with different settings on this computer and finds the fastest, then the largest context that keeps that speed. Takes about a minute, longer for large models."
    >
      <div className="space-y-4">
        {listError ? (
          <p role="alert" className="text-sm text-bad">
            {listError}
          </p>
        ) : models.length === 0 ? (
          <p className="text-sm text-dim">Choose a folder with models above first.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1 space-y-1.5">
                <label htmlFor="tune-model" className="text-sm font-semibold">
                  Model
                </label>
                <SelectMenu
                  id="tune-model"
                  value={(running ? tuner.model?.id : model?.id) ?? ""}
                  disabled={running}
                  options={models.map((m) => ({
                    value: m.id,
                    label: `${m.id} (${(m.bytes / 1e9).toFixed(1)} GB)`,
                  }))}
                  onChange={(id) => {
                    setPicked(id);
                    setSavedPersona(false);
                    tuner.reset();
                  }}
                />
              </div>
              {running ? (
                <Button className="h-9" onClick={tuner.cancel}>
                  Cancel
                </Button>
              ) : (
                <Button
                  className="h-9"
                  icon={Gauge}
                  disabled={busy || !model}
                  onClick={() => {
                    setSavedPersona(false);
                    if (model) onStart(model);
                  }}
                >
                  {serverRunning ? "Stop server and tune" : outcome ? "Tune again" : "Start tuning"}
                </Button>
              )}
            </div>
            <p className="text-xs text-dim">
              Close games and other heavy apps first, and plug in a laptop. Pick the largest
              model you use: settings that suit it suit smaller ones too.
            </p>
          </>
        )}

        {tuner.error && (
          <p role="alert" className="text-sm text-bad">
            {tuner.error}
          </p>
        )}

        {trials.length > 0 && (
          <ul aria-label="Measurements" className="divide-y divide-line/60 border-y border-line">
            {trials.map((t) => (
              <TrialRow key={t.label} trial={t} best={t === best} />
            ))}
          </ul>
        )}

        {outcome && !best && (
          <p role="alert" className="text-sm text-bad">
            This model did not run with any settings. The file may be damaged, or your
            llama-server may be too old for it.
          </p>
        )}

        {best && (
          <div role="status" className="space-y-3">
            <p className="font-semibold">{headline}</p>
            {changed.length > 0 && (
              <dl className="space-y-1.5 text-sm">
                {changed.map((key) => (
                  <div key={key} className="grid gap-x-3 sm:grid-cols-[11rem_1fr]">
                    <dt className="text-dim">
                      {SERVER_STARTUP_PARAMS.find((p) => p.key === key)?.label}
                    </dt>
                    <dd className="break-words">
                      {describe(key, best.flags[key], devices)}{" "}
                      <span className="text-dim">
                        instead of {describe(key, serverFlags[key], devices)}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {!applied && (
                <Button variant="primary" onClick={() => onApply(best.flags)}>
                  Use these settings
                </Button>
              )}
              {savedPersona ? (
                <span className="text-sm text-dim">Saved in Personas</span>
              ) : (
                <Button
                  onClick={() => {
                    if (!tuner.model) return;
                    void onSavePersona(tuner.model, best.flags).then(
                      () => setSavedPersona(true),
                      () => {}, // shown on the Personas screen
                    );
                  }}
                >
                  Save as persona
                </Button>
              )}
            </div>
            <p className="text-xs text-dim">
              {applied
                ? "Start the server to use them. "
                : "Settings apply to every model. "}
              A persona keeps them for this model only.
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}
