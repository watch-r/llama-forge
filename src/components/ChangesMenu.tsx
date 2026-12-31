import { useState } from "react";
import { History, Undo2 } from "lucide-react";
import { AgentChange } from "../lib/agentChanges";
import { Button, ConfirmButton, Popover } from "./ui";

const VERB = { create: "Created", edit: "Edited", move: "Moved", delete: "Deleted" } as const;

function when(ms: number) {
  const minutes = Math.floor((Date.now() - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString()
    ? `today, ${time}`
    : `${date.toLocaleDateString()}, ${time}`;
}

/** Undoes one change and explains it when that is not possible. */
export function UndoButton({ label, onUndo }: { label: string; onUndo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      await onUndo();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button icon={Undo2} aria-label={label} disabled={busy} onClick={() => void undo()}>
        Undo
      </Button>
      {error && (
        <p role="alert" className="basis-full text-xs text-bad">
          {error}
        </p>
      )}
    </>
  );
}

/** Every agent change in this folder that can still be undone, newest first. */
export function ChangesMenu({
  changes,
  onUndo,
  onClear,
}: {
  changes: AgentChange[];
  onUndo: (id: string) => Promise<void>;
  onClear: () => void;
}) {
  return (
    <Popover
      title="Undo changes made by the model"
      width="w-96"
      triggerClassName="h-7 text-xs text-dim"
      trigger={
        <>
          <History size={13} aria-hidden />
          {changes.length} {changes.length === 1 ? "change" : "changes"}
        </>
      }
    >
      {() => (
        <div className="max-h-[min(26rem,60vh)] overflow-y-auto p-3">
          <h3 className="text-sm font-semibold">Changes in this folder</h3>
          <p className="mt-0.5 text-xs text-dim">
            Copies are kept on this computer for up to 30 days or 50 changes.
          </p>
          <ul className="mt-2 divide-y divide-line/60">
            {changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm break-all">
                    {VERB[c.kind]} <span className="font-mono text-xs">{c.path}</span>
                    {c.to && (
                      <>
                        {" "}
                        to <span className="font-mono text-xs">{c.to}</span>
                      </>
                    )}
                  </p>
                  <p className="text-xs text-dim">{when(c.time_ms)}</p>
                </div>
                <UndoButton
                  label={`Undo: ${VERB[c.kind]} ${c.path}`}
                  onUndo={() => onUndo(c.id)}
                />
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <ConfirmButton
              label="Clear list"
              confirmLabel="Delete the saved copies?"
              onConfirm={onClear}
            />
          </div>
        </div>
      )}
    </Popover>
  );
}
