import { describe, expect, test } from "bun:test";
import { getDefaultParams, ParamValues, SERVER_STARTUP_PARAMS } from "../config/llamaParams";
import { Device, Trial, trialArgs, TrialResult, tune, TuneCancelled } from "../lib/tuner";

const INTEL: Device = { id: "Vulkan0", name: "Intel", total_mib: 11727, free_mib: 5700 };
const RTX: Device = { id: "Vulkan1", name: "RTX", total_mib: 4096, free_mib: 3700 };
const base = (change: ParamValues = {}): ParamValues => ({
  ...getDefaultParams(SERVER_STARTUP_PARAMS),
  device: "Vulkan0",
  ...change,
});

type Reply = { prompt: number; reply: number; free?: number; max?: number } | string;

async function run(flags: ParamValues, devices: Device[], answer: (f: ParamValues) => Reply) {
  const seen: ParamValues[] = [];
  let trials: Trial[] = [];
  const outcome = await tune({
    flags,
    devices,
    isCancelled: () => false,
    onTrial: (t) => (trials = t),
    run: async (f): Promise<TrialResult> => {
      seen.push(f);
      const a = answer(f);
      if (typeof a === "string") throw new Error(a);
      return {
        prompt_tps: a.prompt,
        reply_tps: a.reply,
        max_ctx: a.max ?? 262144,
        devices: devices.map((d) => ({ ...d, free_mib: a.free ?? 2000 })),
      };
    },
  });
  return { ...outcome, seen, trials };
}

/** Speeds measured on an Intel iGPU + RTX 3050 Ti laptop with a 4B model. */
const laptop = (f: ParamValues): Reply => {
  if (f.device === "none") return { prompt: 106, reply: 12 };
  if (f.device === "Vulkan0") return { prompt: 80, reply: 6 };
  const ctx = Number(f.ctx_size);
  if (ctx > 16384) return "Not enough memory";
  return { prompt: 1440, reply: 49, free: ctx > 8192 ? 400 : 700 };
};

describe("tune", () => {
  test("moves from the slow integrated chip to the graphics card with more context", async () => {
    const { before, best } = await run(base(), [INTEL, RTX], laptop);
    expect(before?.result?.reply_tps).toBe(6);
    expect(best?.flags).toMatchObject({
      device: "Vulkan1",
      gpu_layers: "all",
      fit: "off",
      ctx_size: 16384,
    });
  });

  test("other settings stay as the user chose them", async () => {
    const { best } = await run(base({ cache_type_k: "q4_0", threads: 6 }), [RTX], laptop);
    expect(best?.flags).toMatchObject({ cache_type_k: "q4_0", threads: 6 });
  });

  test("larger context needs memory to spare", async () => {
    const { best, trials } = await run(base(), [RTX], (f) => {
      const r = laptop(f);
      return typeof r === "string" ? r : { ...r, free: Number(f.ctx_size) > 8192 ? 8 : 700 };
    });
    expect(best?.flags.ctx_size).toBe(8192);
    expect(trials.at(-1)?.note).toBe("too little memory left");
    expect(trials).toContain(best as Trial);
  });

  test("larger context may not cost speed or exceed the model", async () => {
    const slower = await run(base(), [RTX], (f) =>
      f.device === "Vulkan1"
        ? { prompt: 1000, reply: Number(f.ctx_size) > 4096 ? 20 : 49 }
        : { prompt: 50, reply: 5 },
    );
    expect(slower.best?.flags.ctx_size).toBe(4096);
    const short = await run(base(), [RTX], () => ({ prompt: 9, reply: 9, max: 8192 }));
    expect(short.seen.every((f) => Number(f.ctx_size) <= 8192)).toBe(true);
  });

  test("a model that does not fit shares with the processor", async () => {
    const { best } = await run(base(), [RTX], (f) => {
      if (f.device === "none") return { prompt: 50, reply: 5 };
      if (f.fit !== "on" || Number(f.ctx_size) > 4096) return "Not enough memory";
      return { prompt: 300, reply: 15 };
    });
    expect(best?.flags).toMatchObject({ device: "Vulkan1", fit: "on", gpu_layers: "auto" });
  });

  test("small differences do not replace working settings", async () => {
    const flags = base({ device: "Vulkan1", ctx_size: 32768 });
    const { before, best } = await run(flags, [RTX], (f) =>
      f.device === "none"
        ? { prompt: 10, reply: 5 }
        : { prompt: 1000, reply: f.gpu_layers === "all" ? 49.5 : 49 },
    );
    expect(best).toBe(before);
  });

  test("broken current settings are replaced, and nothing working is reported", async () => {
    const fixed = await run(base({ device: "Gone" }), [RTX], (f) =>
      f.device === "Gone" ? "invalid device" : laptop(f),
    );
    expect(fixed.before).toBeNull();
    expect(fixed.best?.flags.device).toBe("Vulkan1");
    const none = await run(base(), [RTX], () => "broken file");
    expect(none).toMatchObject({ before: null, best: null });
  });

  test("the same settings are never measured twice", async () => {
    const { seen } = await run(
      base({ device: "Vulkan1", gpu_layers: "all" }),
      [RTX],
      laptop,
    );
    const keys = seen.map((f) => [f.device, f.gpu_layers, f.fit, f.ctx_size].join());
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("cancelling stops before the next trial", async () => {
    let runs = 0;
    const promise = tune({
      flags: base(),
      devices: [INTEL, RTX],
      onTrial: () => {},
      isCancelled: () => runs > 0,
      run: async () => {
        runs++;
        throw new Error("Cancelled");
      },
    });
    expect(promise).rejects.toBeInstanceOf(TuneCancelled);
    await promise.catch(() => {});
    expect(runs).toBe(1);
  });
});

test("trials load one model instead of a folder", () => {
  const args = trialArgs(base());
  expect(args).not.toContain("--models-dir");
  expect(args).not.toContain("--models-max");
  expect(args.join(" ")).toContain("--device Vulkan0");
});
