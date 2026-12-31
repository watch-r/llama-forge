import { structuredPatch } from "diff";

export type DiffLine = {
  type: "add" | "remove" | "same" | "skip" | "note";
  text: string;
};

export type TextDiff = {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** The files differ too much to line up; `lines` is the old text, then the new. */
  rewritten: boolean;
};

const splitLines = (text: string) =>
  text === "" ? [] : text.replace(/\n$/, "").split("\n");

/** Line changes with three lines of context, or null when nothing changes. */
export function diffText(before: string, after: string): TextDiff | null {
  if (before === after) return null;
  const lines: DiffLine[] = [];
  const patch = structuredPatch("", "", before, after, "", "", {
    context: 3,
    maxEditLength: 2000,
  });

  if (!patch) {
    const old = splitLines(before);
    const next = splitLines(after);
    return {
      lines: [
        ...old.map((text) => ({ type: "remove" as const, text })),
        ...next.map((text) => ({ type: "add" as const, text })),
      ],
      added: next.length,
      removed: old.length,
      rewritten: true,
    };
  }

  const skip = (n: number) => {
    if (n > 0) {
      lines.push({ type: "skip", text: `${n} unchanged ${n === 1 ? "line" : "lines"}` });
    }
  };
  let nextLine = 1;
  for (const hunk of patch.hunks) {
    skip(hunk.oldStart - nextLine);
    nextLine = hunk.oldStart + hunk.oldLines;
    for (const line of hunk.lines) {
      const sign = line[0];
      if (sign === "\\") {
        lines.push({ type: "note", text: "No line break at the end of the file" });
      } else {
        lines.push({
          type: sign === "+" ? "add" : sign === "-" ? "remove" : "same",
          text: line.slice(1),
        });
      }
    }
  }
  if (before !== "") skip(splitLines(before).length + 1 - nextLine);
  return {
    lines,
    added: lines.filter((l) => l.type === "add").length,
    removed: lines.filter((l) => l.type === "remove").length,
    rewritten: false,
  };
}

/** Otherwise such a change shows every line as replaced by an identical one. */
export function lineEndingChange(before: string, after: string): string | null {
  if (!before.includes("\n") || !after.includes("\n")) return null;
  const windows = (text: string) => text.includes("\r\n");
  if (windows(before) === windows(after)) return null;
  return windows(before)
    ? "Line endings change from Windows to Unix style."
    : "Line endings change from Unix to Windows style.";
}
