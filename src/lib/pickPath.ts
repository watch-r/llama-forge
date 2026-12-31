import { homeDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";

export type PathKind = "folder" | "gguf" | "program";

const TITLES: Record<PathKind, string> = {
  folder: "Choose a folder",
  gguf: "Choose a model file",
  program: "Choose the llama-server program",
};

/** The dialog does not understand "~", and a bare program name is not a location. */
export function startLocation(current: string, home: string): string | undefined {
  const path = current.trim().replace(/^~(?=$|[/\\])/, () => home.replace(/[/\\]$/, ""));
  return /[/\\]/.test(path) ? path : undefined;
}

/** Opens the system file dialog; null when cancelled. */
export async function pickPath(kind: PathKind, current: string): Promise<string | null> {
  const home = await homeDir();
  return open({
    title: TITLES[kind],
    directory: kind === "folder",
    multiple: false,
    defaultPath: startLocation(current, home),
    filters: kind === "gguf" ? [{ name: "GGUF models", extensions: ["gguf"] }] : undefined,
  });
}
