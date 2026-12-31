import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyAgentChange,
  ChangePreview,
  clearAgentChanges,
  listAgentChanges,
  previewAgentChange,
  undoAgentChange,
} from "../lib/agentChanges";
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

  const reviewed: ChangePreview = {
    kind: "edit",
    fingerprint: "file:1:a",
    old_text: "x",
    is_dir: false,
    files: 1,
    bytes: 1,
    listed: [],
    undoable: true,
  };

  for (const tool of AGENT_TOOLS) {
    test(`${tool.id} sends the names its Rust command expects`, async () => {
      if (tool.requiresApproval) {
        await applyAgentChange("/work", tool.id, modelArgs, reviewed);
      } else {
        await executeAgentTool("/work", tool.id, modelArgs);
      }
      expect(calls).toHaveLength(1);
      expect(Object.keys(calls[0].args).sort()).toEqual(
        expectedArgs(
          tool.requiresApproval ? "agent_changes.rs" : "agent_fs.rs",
          calls[0].command,
        ),
      );
    });
  }

  test("agent__move_path keeps source and destination the right way round", async () => {
    await applyAgentChange("/work", "agent__move_path", modelArgs, null);
    expect(calls[0].args).toEqual({
      root: "/work",
      fromPath: "a.txt",
      toPath: "b.txt",
    });
  });

  test("preview, list, undo and clear send the names Rust expects", async () => {
    await previewAgentChange("/work", "agent__delete_file", modelArgs);
    await listAgentChanges("/work");
    await undoAgentChange("1-2");
    await clearAgentChanges("/work");
    expect(calls).toHaveLength(4);
    for (const { command, args } of calls) {
      expect(Object.keys(args).sort()).toEqual(expectedArgs("agent_changes.rs", command));
    }
    expect(calls[0].args.delete).toBe(true);
  });

  test("approval passes on exactly what was reviewed", async () => {
    await applyAgentChange("/work", "agent__delete_file", modelArgs, reviewed);
    expect(calls[0].args).toMatchObject({ reviewed: "file:1:a", allowPermanent: false });
    await applyAgentChange("/work", "agent__delete_file", modelArgs, {
      ...reviewed,
      undoable: false,
    });
    expect(calls[1].args.allowPermanent).toBe(true);
    // Without a preview nothing counts as reviewed, so Rust refuses
    await applyAgentChange("/work", "agent__write_file", modelArgs, null);
    expect(calls[2].args).toMatchObject({ reviewed: "", allowPermanent: false });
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
