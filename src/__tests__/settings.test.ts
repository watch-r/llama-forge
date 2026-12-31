import { describe, expect, test } from "bun:test";
import { parseSettings } from "../lib/settings";

const parse = (value: unknown) => parseSettings(JSON.stringify(value));

describe("parseSettings", () => {
  test("nothing saved or damaged data gives defaults", () => {
    const fresh = parseSettings(null);
    expect(fresh.serverFlags.ctx_size).toBe(4096);
    expect(fresh.reasoningBudget).toBe("off");
    for (const raw of ["{oops", "null", "[]", '"text"', "7"]) {
      expect(parseSettings(raw)).toEqual(fresh);
    }
  });

  test("saved settings survive a round trip", () => {
    const saved = {
      ...parseSettings(null),
      binaryPath: "/opt/llama-server",
      activePersonaId: "p1",
      systemPrompt: "Be brief.",
      activeModelId: "m1",
      agentRootPath: "/work",
      enabledBuiltinToolIds: ["calculator"],
    };
    saved.serverFlags.ctx_size = 16384;
    saved.samplerParams.temperature = 0.2;
    expect(parse(saved)).toEqual(saved);
  });

  test("an emptied models folder stays empty", () => {
    expect(parse({ serverFlags: { models_dir: "" } }).serverFlags.models_dir).toBe("");
  });

  test("invalid and unknown values fall back one by one", () => {
    const s = parse({
      binaryPath: 5,
      reasoningBudget: "huge",
      enabledBuiltinToolIds: ["calculator", 3],
      serverFlags: { ctx_size: "big", fit: "maybe", threads: 8, gone: 1 },
    });
    expect(s.binaryPath).toBe(parseSettings(null).binaryPath);
    expect(s.reasoningBudget).toBe("off");
    expect(s.enabledBuiltinToolIds).toEqual(["calculator"]);
    expect(s.serverFlags).toMatchObject({ ctx_size: 4096, fit: "off", threads: 8 });
    expect("gone" in s.serverFlags).toBe(false);
  });

  test("setup is due only on a fresh install or when left unfinished", () => {
    expect(parseSettings(null).setupDone).toBe(false);
    expect(parse({ binaryPath: "/opt/llama-server" }).setupDone).toBe(true);
    expect(parse({ binaryPath: "/opt/llama-server", setupDone: false }).setupDone).toBe(false);
  });

  test("defaults do not assume one person's folders or graphics card", () => {
    expect(parseSettings(null).serverFlags).toMatchObject({ models_dir: "~/models", device: "" });
  });

  test("a system prompt is not kept without its persona", () => {
    expect(parse({ systemPrompt: "Hidden", activePersonaId: null }).systemPrompt).toBe("");
  });
});
