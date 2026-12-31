import { useMemo } from "react";
import { ChangePreview } from "../lib/agentChanges";
import { diffText, DiffLine, lineEndingChange } from "../lib/diff";

const LINE_STYLE: Record<DiffLine["type"], { cls: string; sign: string; name?: string }> = {
  add: { cls: "bg-ok-soft", sign: "+", name: "Added" },
  remove: { cls: "bg-bad-soft", sign: "-", name: "Removed" },
  same: { cls: "", sign: " " },
  skip: { cls: "py-1 text-dim", sign: " " },
  note: { cls: "text-dim", sign: " " },
};

/** Enough to review by hand; anything longer says how much is left. */
const MAX_LINES = 1500;

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const count = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

function Lines({ lines }: { lines: DiffLine[] }) {
  const hidden = lines.length - MAX_LINES;
  return (
    <div
      role="region"
      aria-label="Changes"
      tabIndex={0}
      className="max-h-80 overflow-auto rounded-md border border-line bg-well py-1 font-mono text-xs leading-relaxed"
    >
      <div className="w-max min-w-full">
        {lines.slice(0, MAX_LINES).map((line, i) => {
          const style = LINE_STYLE[line.type];
          return (
            <div key={i} className={`flex px-2.5 ${style.cls}`}>
              <span aria-hidden className="w-4 shrink-0 text-dim select-none">
                {style.sign}
              </span>
              {style.name && <span className="sr-only">{style.name}: </span>}
              <span className="whitespace-pre">{line.text || " "}</span>
            </div>
          );
        })}
        {hidden > 0 && <p className="px-2.5 py-1 text-dim">{hidden} more lines not shown</p>}
      </div>
    </div>
  );
}

/** What an agent write or delete does to the file, before and after. */
export function ChangeView({
  path,
  preview,
  content,
}: {
  path: string;
  preview: ChangePreview;
  /** The new text of a write. */
  content: string;
}) {
  const { kind, old_text: before, is_dir, files, bytes } = preview;
  const deleting = kind === "delete";
  const after = deleting ? "" : content;
  const readable = kind === "create" || before !== null;
  const diff = useMemo(
    () => (readable ? diffText(before ?? "", after) : null),
    [readable, before, after],
  );
  const endings = deleting ? null : lineEndingChange(before ?? "", after);

  let summary: string;
  if (deleting) {
    summary = is_dir
      ? `Deletes this folder with ${count(files, "file")}, ${formatBytes(bytes)}.`
      : `Deletes this file, ${formatBytes(bytes)}.`;
  } else if (kind === "create") {
    summary = after ? `Creates a new file with ${count(diff?.added ?? 0, "line")}.` : "Creates an empty file.";
  } else if (!readable) {
    summary = `Replaces a file that can't be shown as text here, ${formatBytes(bytes)}. This is the new text:`;
  } else if (!diff) {
    summary = "The file already has exactly this text.";
  } else {
    summary = `${diff.rewritten ? "Rewrites the file. " : ""}Adds ${count(diff.added, "line")}, removes ${diff.removed}.`;
  }

  const lines =
    diff?.lines ??
    (!readable && !deleting
      ? after.split("\n").map((text) => ({ type: "add" as const, text }))
      : []);

  return (
    <div className="space-y-2 text-sm">
      <p className="font-mono break-all">{path}</p>
      <p className="text-dim">
        {summary} {endings}
      </p>
      {lines.length > 0 && <Lines lines={lines} />}
      {is_dir && preview.listed.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-md border border-line bg-well px-2.5 py-2 font-mono text-xs leading-relaxed">
          {preview.listed.map((file) => (
            <li key={file} className="break-all">
              {file}
            </li>
          ))}
          {files > preview.listed.length && (
            <li className="text-dim">and {count(files - preview.listed.length, "more file")}</li>
          )}
        </ul>
      )}
      {!preview.undoable && (
        <p role="alert" className="text-bad">
          This is too large to keep a copy of, so it can't be undone.
        </p>
      )}
    </div>
  );
}
