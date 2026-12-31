import { ApiChatMessage, ApiToolCall } from "./chatStream";

/** All tool calls the model made in one assistant turn. */
export type ToolBatch = {
  sessionId: string;
  history: ApiChatMessage[];
  toolCalls: ApiToolCall[];
  results: Map<string, string>;
  cancelled: boolean;
};

export function createToolBatch(
  sessionId: string,
  history: ApiChatMessage[],
  toolCalls: ApiToolCall[],
): ToolBatch {
  return { sessionId, history, toolCalls, results: new Map(), cancelled: false };
}

/** Abandons a batch, e.g. because the user sent a new message instead of answering. */
export function cancelToolBatch(batch: ToolBatch): void {
  batch.cancelled = true;
}

/**
 * Stores one tool result. Returns the messages for the next completion once every
 * call in the batch has a result, or null while others are still outstanding.
 */
export function recordToolResult(
  batch: ToolBatch,
  toolCallId: string,
  content: string,
): ApiChatMessage[] | null {
  batch.results.set(toolCallId, content);
  if (batch.cancelled) return null;

  const toolMessages: ApiChatMessage[] = [];
  for (const call of batch.toolCalls) {
    const result = batch.results.get(call.id);
    if (result === undefined) return null;
    toolMessages.push({
      role: "tool",
      tool_call_id: call.id,
      name: call.function.name,
      content: result,
    });
  }
  return [...batch.history, ...toolMessages];
}
