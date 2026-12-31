import { invoke } from "@tauri-apps/api/core";

export type ChangeKind = "create" | "edit" | "move" | "delete";

/** What a pending write or delete would touch right now. */
export type ChangePreview = {
  kind: ChangeKind;
  fingerprint: string;
  /** Null for binary files, long files and folders. */
  old_text: string | null;
  is_dir: boolean;
  files: number;
  bytes: number;
  listed: string[];
  undoable: boolean;
};

/** A change that can still be undone. */
export type AgentChange = {
  id: string;
  kind: ChangeKind;
  path: string;
  to: string | null;
  time_ms: number;
};

type Applied = { message: string; change_id: string | null };

const parse = (json: string): Record<string, unknown> =>
  json.trim() ? (JSON.parse(json) as Record<string, unknown>) : {};
const text = (value: unknown) => String(value ?? "");

/** Moves lose nothing and have no preview. */
export const hasPreview = (tool: string) =>
  tool === "agent__write_file" || tool === "agent__delete_file";

export async function previewAgentChange(
  root: string,
  tool: string,
  argumentsJson: string,
): Promise<ChangePreview> {
  return invoke<ChangePreview>("agent_preview_change", {
    root,
    relPath: text(parse(argumentsJson).rel_path),
    delete: tool === "agent__delete_file",
  });
}

/** Runs an approved change. Rust refuses it if the file differs from the preview. */
export async function applyAgentChange(
  root: string,
  tool: string,
  argumentsJson: string,
  preview: ChangePreview | null,
): Promise<Applied> {
  const args = parse(argumentsJson);
  const review = {
    reviewed: preview?.fingerprint ?? "",
    allowPermanent: preview ? !preview.undoable : false,
  };
  switch (tool) {
    case "agent__write_file":
      return invoke<Applied>("agent_write_file", {
        root,
        relPath: text(args.rel_path),
        content: text(args.content),
        ...review,
      });
    case "agent__delete_file":
      return invoke<Applied>("agent_delete_file", {
        root,
        relPath: text(args.rel_path),
        ...review,
      });
    case "agent__move_path":
      return invoke<Applied>("agent_move_path", {
        root,
        fromPath: text(args.from_path),
        toPath: text(args.to_path),
      });
    default:
      throw new Error(`Unknown Agent tool: ${tool}`);
  }
}

export const isStaleError = (message: string) =>
  message.startsWith("Changed since review");

export const undoAgentChange = (id: string) =>
  invoke<void>("agent_undo_change", { id });
export const listAgentChanges = (root: string) =>
  invoke<AgentChange[]>("agent_list_changes", { root });
export const clearAgentChanges = (root: string) =>
  invoke<void>("agent_clear_changes", { root });
