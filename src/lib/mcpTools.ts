import { invoke } from "@tauri-apps/api/core";

/** Calls a tool on a connected MCP server. */
export async function callMcpTool(
  serverId: string,
  toolName: string,
  argumentsJson: string,
): Promise<unknown> {
  return await invoke<unknown>("mcp_call_tool", {
    id: serverId,
    toolName,
    argumentsJson,
  });
}
