import { describe, expect, test } from "bun:test";
import { ApiChatMessage, ApiToolCall } from "../lib/chatStream";
import {
  cancelToolBatch,
  createToolBatch,
  recordToolResult,
} from "../lib/toolBatch";

const call = (id: string, name: string): ApiToolCall => ({
  id,
  type: "function",
  function: { name, arguments: "{}" },
});
const read = call("c1", "agent__read_file");
const write = call("c2", "agent__write_file");
const history: ApiChatMessage[] = [
  { role: "user", content: "read then write" },
  { role: "assistant", content: "", tool_calls: [read, write] },
];
const newBatch = () => createToolBatch("s1", history, [read, write]);

describe("tool batches", () => {
  test("waits until every tool call has a result", () => {
    const batch = newBatch();
    expect(recordToolResult(batch, "c1", "file text")).toBeNull();
    expect(recordToolResult(batch, "c2", "written")).not.toBeNull();
  });

  test("sends all results in call order, whatever order they finished in", () => {
    const batch = newBatch();
    recordToolResult(batch, "c2", "written");
    expect(recordToolResult(batch, "c1", "file text")).toEqual([
      ...history,
      {
        role: "tool",
        tool_call_id: "c1",
        name: "agent__read_file",
        content: "file text",
      },
      {
        role: "tool",
        tool_call_id: "c2",
        name: "agent__write_file",
        content: "written",
      },
    ]);
  });

  test("continues straight away for a single tool call", () => {
    const batch = createToolBatch("s1", history, [read]);
    expect(recordToolResult(batch, "c1", "file text")).toHaveLength(3);
  });

  test("never continues a cancelled batch", () => {
    const batch = newBatch();
    recordToolResult(batch, "c1", "file text");
    cancelToolBatch(batch);
    expect(recordToolResult(batch, "c2", "written")).toBeNull();
  });
});
