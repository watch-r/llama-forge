import { useState } from "react";
import { Check, ChevronRight, CircleSlash, LoaderCircle, ShieldQuestion, TriangleAlert, X } from "lucide-react";
import { AGENT_TOOLS } from "../lib/agentTools";
import { BUILTIN_TOOLS } from "../lib/builtinTools";
import { Button, IconButton } from "./ui";

export type ToolExecutionCard = {
  id: string;
  namespacedName: string;
  serverName: string;
  argumentsJson: string;
  status: "pending" | "running" | "done" | "error" | "rejected";
  output?: string;
  durationMs?: number;
};

const ARG_LABELS: Record<string, string> = {
  rel_path: "Path",
  from_path: "From",
  to_path: "To",
  content: "Content",
};

function parseArgs(json: string): Array<[string, string]> | null {
  try {
    const parsed = JSON.parse(json || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return Object.entries(parsed).map(([k, v]) => [
      ARG_LABELS[k] ?? k,
      typeof v === "string" ? v : JSON.stringify(v, null, 2),
    ]);
  } catch {
    return null;
  }
}

/** Shows exactly what a tool was asked to do; malformed JSON is shown as is. */
function Args({ json }: { json: string }) {
  const args = parseArgs(json);
  if (args?.length === 0) return <p className="text-sm text-dim">No input.</p>;
  return (
    <dl className="space-y-2 text-sm">
      {(args ?? [["Input", json] as [string, string]]).map(([k, v]) => (
        <div key={k} className="grid grid-cols-[5.5rem_1fr] gap-2">
          <dt className="truncate text-dim" title={k}>{k}</dt>
          <dd className="max-h-48 min-w-0 overflow-auto font-mono break-words whitespace-pre-wrap">
            {v || <span className="text-dim">(empty)</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const STATUS = {
  pending: { icon: ShieldQuestion, cls: "text-straw-ink", text: "Needs your approval" },
  running: { icon: LoaderCircle, cls: "text-hot animate-spin", text: "Running" },
  done: { icon: Check, cls: "text-ok", text: "Done" },
  error: { icon: TriangleAlert, cls: "text-bad", text: "Failed" },
  rejected: { icon: CircleSlash, cls: "text-dim", text: "Rejected" },
} as const;

export function ToolCard({
  card,
  onApprove,
  onReject,
  onDismiss,
}: {
  card: ToolExecutionCard;
  onApprove: () => void;
  onReject: () => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const pending = card.status === "pending";
  const status = STATUS[card.status];
  const Icon = status.icon;
  const known = [...AGENT_TOOLS, ...BUILTIN_TOOLS].find((t) => t.id === card.namespacedName);

  return (
    <div
      className={`rounded-lg border ${
        pending ? "border-straw-ink bg-panel" : "border-line"
      }`}
    >
      <div className="flex min-h-10 items-center gap-2.5 py-1 pr-1.5 pl-3 text-sm">
        <Icon size={16} aria-hidden className={`shrink-0 ${status.cls}`} />
        <span className="truncate font-semibold" title={card.namespacedName}>
          {known?.label ?? card.namespacedName}
        </span>
        <span className="min-w-0 flex-1 truncate text-dim">
          {status.text}
          {card.durationMs !== undefined &&
            card.status === "done" &&
            ` in ${card.durationMs < 1000 ? `${card.durationMs} ms` : `${(card.durationMs / 1000).toFixed(1)} s`}`}
        </span>
        {!pending && card.status !== "running" && (
          <>
            <Button
              variant="ghost"
              aria-expanded={open}
              className="px-2"
              onClick={() => setOpen(!open)}
            >
              <ChevronRight
                size={14}
                aria-hidden
                className={`transition-transform ${open ? "rotate-90" : ""}`}
              />
              Details
            </Button>
            <IconButton icon={X} label="Dismiss" onClick={onDismiss} />
          </>
        )}
      </div>

      {pending && (
        <div className="space-y-3 px-3 pt-1 pb-3">
          <Args json={card.argumentsJson} />
          <div className="flex gap-2">
            <Button variant="primary" onClick={onApprove}>
              Approve
            </Button>
            <Button onClick={onReject}>Reject</Button>
          </div>
        </div>
      )}

      {open && !pending && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <Args json={card.argumentsJson} />
          {card.output && (
            <pre className="max-h-72 overflow-auto rounded-md bg-well p-2.5 font-mono text-xs break-words whitespace-pre-wrap">
              {card.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
