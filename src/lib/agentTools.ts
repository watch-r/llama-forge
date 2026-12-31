import { invoke } from "@tauri-apps/api/core";
import { ApiToolDef } from "./chatStream";

export type AgentToolDef = ApiToolDef & {
  id: string;
  label: string;
  requiresApproval: boolean;
};

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    id: "agent__list_dir",
    label: "List Directory",
    requiresApproval: false,
    type: "function",
    function: {
      name: "agent__list_dir",
      description:
        "List files and subfolders inside the attached workspace folder. Use '' or '.' for the root folder.",
      parameters: {
        type: "object",
        properties: {
          rel_path: {
            type: "string",
            description: "Relative path inside the attached folder (default '.').",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    id: "agent__read_file",
    label: "Read File",
    requiresApproval: false,
    type: "function",
    function: {
      name: "agent__read_file",
      description:
        "Read the contents of a UTF-8 text file inside the attached workspace folder.",
      parameters: {
        type: "object",
        properties: {
          rel_path: {
            type: "string",
            description: "Relative path of the file to read.",
          },
        },
        required: ["rel_path"],
        additionalProperties: false,
      },
    },
  },
  {
    id: "agent__write_file",
    label: "Write File",
    requiresApproval: true,
    type: "function",
    function: {
      name: "agent__write_file",
      description:
        "Create or overwrite a file inside the attached workspace folder. Requires user approval.",
      parameters: {
        type: "object",
        properties: {
          rel_path: {
            type: "string",
            description: "Relative path of the file to create or overwrite.",
          },
          content: {
            type: "string",
            description: "Full UTF-8 text content to write.",
          },
        },
        required: ["rel_path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    id: "agent__move_path",
    label: "Move / Rename",
    requiresApproval: true,
    type: "function",
    function: {
      name: "agent__move_path",
      description:
        "Move or rename a file or folder inside the attached workspace folder. Requires user approval.",
      parameters: {
        type: "object",
        properties: {
          from_path: {
            type: "string",
            description: "Existing relative source path.",
          },
          to_path: {
            type: "string",
            description: "Relative destination path.",
          },
        },
        required: ["from_path", "to_path"],
        additionalProperties: false,
      },
    },
  },
  {
    id: "agent__delete_file",
    label: "Delete Path",
    requiresApproval: true,
    type: "function",
    function: {
      name: "agent__delete_file",
      description:
        "Delete a file or folder inside the attached workspace folder. Requires user approval.",
      parameters: {
        type: "object",
        properties: {
          rel_path: {
            type: "string",
            description: "Relative path to delete.",
          },
        },
        required: ["rel_path"],
        additionalProperties: false,
      },
    },
  },
];

export function isAgentToolName(name: string): boolean {
  return name.startsWith("agent__");
}

export function agentToolRequiresApproval(name: string): boolean {
  return AGENT_TOOLS.find((t) => t.id === name)?.requiresApproval ?? true;
}

export async function executeAgentTool(
  root: string,
  name: string,
  argumentsJson: string,
): Promise<string> {
  let args: Record<string, unknown> = {};
  if (argumentsJson.trim()) {
    args = JSON.parse(argumentsJson) as Record<string, unknown>;
  }

  switch (name) {
    case "agent__list_dir": {
      const res = await invoke<unknown>("agent_list_dir", {
        root,
        rel_path: String(args.rel_path ?? "."),
      });
      return JSON.stringify(res, null, 2);
    }
    case "agent__read_file": {
      return await invoke<string>("agent_read_file", {
        root,
        rel_path: String(args.rel_path ?? ""),
      });
    }
    case "agent__write_file": {
      return await invoke<string>("agent_write_file", {
        root,
        rel_path: String(args.rel_path ?? ""),
        content: String(args.content ?? ""),
      });
    }
    case "agent__move_path": {
      return await invoke<string>("agent_move_path", {
        root,
        from_path: String(args.from_path ?? ""),
        to_path: String(args.to_path ?? ""),
      });
    }
    case "agent__delete_file": {
      return await invoke<string>("agent_delete_file", {
        root,
        rel_path: String(args.rel_path ?? ""),
      });
    }
    default:
      throw new Error(`Unknown Agent tool: ${name}`);
  }
}
