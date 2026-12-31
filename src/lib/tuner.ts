import { invoke } from "@tauri-apps/api/core";
import { buildServerArgs, ParamValues } from "../config/llamaParams";

export type Device = { id: string; name: string; total_mib: number; free_mib: number };

export type ModelFile = { id: string; path: string; mmproj: string | null; bytes: number };

export type TrialResult = {
  prompt_tps: number;
  reply_tps: number;
  max_ctx: number | null;
  devices: Device[];
};

export type Trial = {
  label: string;
  flags: ParamValues;
  status: "running" | "done" | "failed";
  result?: TrialResult;
  error?: string;
  /** Why a trial that ran was still not chosen. */
  note?: string;
};

export type TuneOutcome = {
  /** Missing when the current settings do not run at all. */
  before: Trial | null;
  /** Missing when nothing ran. */
  best: Trial | null;
};

/** The settings a tune may change. */
export const TUNED_KEYS = ["device", "gpu_layers", "fit", "ctx_size"] as const;

const CONTEXT_SIZES = [8192, 16384, 32768];
/** The desktop and other apps take graphics memory too. */
const SPARE_MIB = 256;
/** Smaller differences than this are noise between runs. */
const CLEARLY_FASTER = 0.95;
const SAME_SPEED = 0.9;

export class TuneCancelled extends Error {}

/** Seconds for a typical turn: reading 500 tokens, writing 200. */
export function turnSeconds(r: TrialResult): number {
  return 500 / r.prompt_tps + 200 / r.reply_tps;
}

export function pickTuned(flags: ParamValues): ParamValues {
  return Object.fromEntries(TUNED_KEYS.map((k) => [k, flags[k]]));
}

export function sameTuning(a: ParamValues, b: ParamValues): boolean {
  return TUNED_KEYS.every((k) => String(a[k] ?? "") === String(b[k] ?? ""));
}

/** Startup arguments for one model; the folder options belong to router mode. */
export function trialArgs(flags: ParamValues): string[] {
  return buildServerArgs({ ...flags, models_dir: "" });
}

const context = (n: number) => `${n.toLocaleString("en-US")} context`;

/**
 * Finds the fastest device for a model, then the largest context that keeps that
 * speed. Runs one trial at a time, because parallel ones would slow each other down.
 */
export async function tune(options: {
  flags: ParamValues;
  devices: Device[];
  run: (flags: ParamValues) => Promise<TrialResult>;
  onTrial: (trials: Trial[]) => void;
  isCancelled: () => boolean;
}): Promise<TuneOutcome> {
  const { flags, devices, run, onTrial, isCancelled } = options;
  const trials: Trial[] = [];

  const attempt = async (label: string, change: ParamValues): Promise<Trial> => {
    const wanted = { ...flags, ...change };
    const earlier = trials.find((t) => sameTuning(t.flags, wanted));
    if (earlier) return earlier;
    if (isCancelled()) throw new TuneCancelled();

    const index = trials.push({ label, flags: wanted, status: "running" }) - 1;
    onTrial([...trials]);
    try {
      const result = await run(wanted);
      trials[index] = { ...trials[index], status: "done", result };
    } catch (err) {
      if (isCancelled()) throw new TuneCancelled();
      const error = err instanceof Error ? err.message : String(err);
      trials[index] = { ...trials[index], status: "failed", error };
    }
    if (isCancelled()) throw new TuneCancelled();
    onTrial([...trials]);
    return trials[index];
  };

  const current = await attempt("Your current settings", {});

  for (const { id, name } of devices) {
    const whole = await attempt(name, { device: id, gpu_layers: "all", fit: "off" });
    const left = whole.result?.devices.find((d) => d.id === id)?.free_mib;
    if (!whole.result || (left !== undefined && left < SPARE_MIB)) {
      await attempt(`${name}, sharing with the processor`, {
        device: id,
        gpu_layers: "auto",
        fit: "on",
      });
    }
  }
  if (devices.length > 1 && !trials.some((t) => t.result && t.flags.gpu_layers === "all")) {
    await attempt("All graphics devices together", { device: "", gpu_layers: "auto", fit: "on" });
  }
  await attempt("Processor only", { device: "none", gpu_layers: "0", fit: "off" });

  const ran = trials.filter((t) => t.result);
  if (ran.length === 0) return { before: null, best: null };
  const seconds = (t: Trial) => (t.result ? turnSeconds(t.result) : Infinity);
  let best = ran.reduce((a, b) => (seconds(b) < seconds(a) ? b : a));
  // Do not change a working setup for a difference that is only noise
  if (current.result && seconds(best) > seconds(current) * CLEARLY_FASTER) best = current;

  const fastest = seconds(best);
  const limit = best.result?.max_ctx ?? Infinity;
  if (best.flags.device !== "none") {
    for (const size of CONTEXT_SIZES) {
      if (size <= Number(flags.ctx_size) || size > limit) continue;
      const larger = await attempt(`${best.label.split(", ")[0]}, ${context(size)}`, {
        ...best.flags,
        ctx_size: size,
      });
      if (!larger.result) break;
      const reject = (note: string) => {
        trials[trials.indexOf(larger)] = { ...larger, note };
        onTrial([...trials]);
      };
      if (seconds(larger) * SAME_SPEED > fastest) {
        reject("slower");
        break;
      }
      const used = larger.result.devices.filter(
        (d) => !best.flags.device || d.id === best.flags.device,
      );
      if (used.some((d) => d.free_mib < SPARE_MIB)) {
        reject("too little memory left");
        break;
      }
      best = larger;
    }
  }
  return { before: current.result ? current : null, best };
}

export const listTuneModels = (modelsDir: string, modelPath: string) =>
  invoke<ModelFile[]>("tune_models", { modelsDir, modelPath });
export const listTuneDevices = (binaryPath: string) =>
  invoke<Device[]>("tune_devices", { binaryPath });
export const runTuneTrial = (binaryPath: string, model: ModelFile, flags: ParamValues) =>
  invoke<TrialResult>("tune_trial", {
    binaryPath,
    model: model.path,
    mmproj: model.mmproj,
    args: trialArgs(flags),
  });
export const cancelTuneTrial = () => invoke<void>("tune_cancel");
