import { describe, expect, test } from "bun:test";
import {
  buildServerArgs,
  computeServerConfigHash,
  getDefaultParams,
  isRouterMode,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { interpolateUrlTemplate } from "../db/customTools";
import {
  buildSkillsSystemAppendix,
  parseSkillMarkdown,
  Skill,
} from "../db/skills";
import { executeBuiltinTool } from "../lib/builtinTools";
import { normalizeMessagesForChat } from "../lib/chatStream";
import { matchModelIdFromPath, parseModelBadges } from "../lib/modelsApi";

describe("normalizeMessagesForChat", () => {
  test("drops leading assistant, merges consecutive same-role turns, keeps one system", () => {
    const result = normalizeMessagesForChat("You are helpful.", [
      { role: "assistant", content: "ignored leading reply" },
      { role: "user", content: "Hi" },
      { role: "user", content: "How are you?" },
      { role: "assistant", content: "Good!" },
      { role: "assistant", content: "   " },
      { role: "assistant", content: "How can I help?" },
      { role: "user", content: "Thanks" },
    ]);

    expect(result).toEqual([
      { role: "system", content: "You are helpful." },
      { role: "user", content: "Hi\n\nHow are you?" },
      { role: "assistant", content: "Good!\n\nHow can I help?" },
      { role: "user", content: "Thanks" },
    ]);
  });

  test("omits empty system prompt", () => {
    const result = normalizeMessagesForChat("   ", [
      { role: "user", content: "Hello" },
    ]);
    expect(result).toEqual([{ role: "user", content: "Hello" }]);
  });
});

describe("llamaParams", () => {
  test("router mode hash ignores model path and changes on flag updates", () => {
    const defaults = getDefaultParams(SERVER_STARTUP_PARAMS);
    expect(isRouterMode(defaults)).toBe(true);

    const h1 = computeServerConfigHash("model-a.gguf", defaults);
    const h2 = computeServerConfigHash("model-b.gguf", defaults);
    expect(h1).toBe(h2);

    const h3 = computeServerConfigHash("model-a.gguf", {
      ...defaults,
      ctx_size: 8192,
    });
    expect(h1).not.toBe(h3);
  });

  test("buildServerArgs never emits deprecated --no-mmap or --mlock flags", () => {
    const defaults = getDefaultParams(SERVER_STARTUP_PARAMS);
    const args = buildServerArgs(defaults);
    expect(args).not.toContain("--no-mmap");
    expect(args).not.toContain("--mlock");
    expect(args).toContain("--load-mode");
    expect(args).toContain("--cache-type-k");
    expect(args).toContain("q8_0");
  });
});

describe("modelsApi helpers", () => {
  test("parses parameter size and quant badges", () => {
    expect(parseModelBadges("Huihui-Qwen3.5-4B-abliterated.Q4_K_M")).toEqual({
      params: "4B",
      quant: "Q4_K_M",
    });
    expect(parseModelBadges("LFM3-1.7B-Q8_0")).toEqual({
      params: "1.7B",
      quant: "Q8_0",
    });
  });

  test("matches model ID from path", () => {
    const models = [
      { id: "Qwen3.5-4B", status: "unloaded" as const },
      { id: "LFM3-1.7B-Q8_0", status: "loaded" as const },
    ];
    expect(matchModelIdFromPath("/home/u/models/Qwen3.5-4B.gguf", models)).toBe(
      "Qwen3.5-4B",
    );
  });
});

describe("builtinTools", () => {
  test("safely evaluates arithmetic expressions", () => {
    const out = JSON.parse(
      executeBuiltinTool("builtin__calculate_math", '{"expression":"(12.5 * 4) + 2^3"}'),
    ) as { result: number };
    expect(out.result).toBe(58);
  });

  test("rejects unsafe characters and division by zero", () => {
    expect(() =>
      executeBuiltinTool("builtin__calculate_math", '{"expression":"process.exit(1)"}'),
    ).toThrow();
    expect(() =>
      executeBuiltinTool("builtin__calculate_math", '{"expression":"10/0"}'),
    ).toThrow();
  });

  test("returns current datetime JSON", () => {
    const out = JSON.parse(
      executeBuiltinTool("builtin__current_datetime", "{}"),
    ) as { iso: string; timezone: string };
    expect(typeof out.iso).toBe("string");
    expect(out.iso.length).toBeGreaterThan(10);
  });
});

describe("skills helpers", () => {
  test("parses SKILL.md YAML frontmatter", () => {
    const parsed = parseSkillMarkdown(
      `---\nname: rust-reviewer\ndescription: Reviews Rust code\n---\n\nAlways check ownership and error handling.`,
    );
    expect(parsed.name).toBe("rust-reviewer");
    expect(parsed.description).toBe("Reviews Rust code");
    expect(parsed.instructions).toBe(
      "Always check ownership and error handling.",
    );
  });

  test("builds system prompt appendix only from enabled skills", () => {
    const skills: Skill[] = [
      {
        id: "1",
        name: "Concise",
        description: "Be brief",
        instructions: "Answer in 2 sentences.",
        trigger_mode: "always",
        enabled: true,
        updated_at: "",
      },
      {
        id: "2",
        name: "Disabled",
        description: "",
        instructions: "Should not appear",
        trigger_mode: "always",
        enabled: false,
        updated_at: "",
      },
    ];
    const appendix = buildSkillsSystemAppendix(skills);
    expect(appendix).toContain("### Skill: Concise");
    expect(appendix).not.toContain("Should not appear");
  });
});

describe("customTools helpers", () => {
  test("interpolates URL placeholders with encoding", () => {
    const url = interpolateUrlTemplate(
      "https://api.example.com/search?q={{query}}&lang={{lang}}",
      { query: "hello world", lang: "en" },
    );
    expect(url).toBe("https://api.example.com/search?q=hello%20world&lang=en");
  });
});
