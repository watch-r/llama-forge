import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TOOLS, executeAgentTool } from "../lib/agentTools";
import { callMcpTool } from "../lib/mcpTools";

const RUST_SRC = join(import.meta.dir, "../../src-tauri/src");

/** Argument names Tauri expects from JS: Rust parameter names in camelCase. */
function expectedArgs(file: string, command: string): string[] {
  const source = readFileSync(join(RUST_SRC, file), "utf8");
  const signature = source.match(
    new RegExp(`#\\[tauri::command\\]\\s*pub (?:async )?fn ${command}\\(([^)]*)\\)`),
  );
  if (!signature) throw new Error(`Command ${command} not found in ${file}`);
  return [...signature[1].matchAll(/(\w+):\s/g)]
    .map((m) => m[1])
    .filter((name) => name !== "state" && name !== "app")
    .map((name) => name.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()))
    .sort();
}

type Call = { command: string; args: Record<string, unknown> };
let calls: Call[] = [];
const globals = globalThis as { window?: unknown };
const originalWindow = globals.window;

beforeEach(() => {
  calls = [];
  globals.window = {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: Record<string, unknown>) => {
        calls.push({ command, args });
        return "ok";
      },
    },
  };
});

afterEach(() => {
  globals.window = originalWindow;
});

describe("Tauri command arguments", () => {
  const modelArgs = JSON.stringify({
    rel_path: "a.txt",
    from_path: "a.txt",
    to_path: "b.txt",
    content: "hi",
  });

  for (const tool of AGENT_TOOLS) {
    test(`${tool.id} sends the names its Rust command expects`, async () => {
      await executeAgentTool("/work", tool.id, modelArgs);
      expect(calls).toHaveLength(1);
      expect(Object.keys(calls[0].args).sort()).toEqual(
        expectedArgs("agent_fs.rs", calls[0].command),
      );
    });
  }

  test("agent__move_path keeps source and destination the right way round", async () => {
    await executeAgentTool("/work", "agent__move_path", modelArgs);
    expect(calls[0].args).toEqual({
      root: "/work",
      fromPath: "a.txt",
      toPath: "b.txt",
    });
  });

  test("callMcpTool sends the names mcp_call_tool expects", async () => {
    await callMcpTool("srv", "search", '{"q":1}');
    expect(calls[0].command).toBe("mcp_call_tool");
    expect(Object.keys(calls[0].args).sort()).toEqual(
      expectedArgs("mcp_manager.rs", "mcp_call_tool"),
    );
    expect(calls[0].args).toEqual({
      id: "srv",
      toolName: "search",
      argumentsJson: '{"q":1}',
    });
  });
});
