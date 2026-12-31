import { useEffect, useRef } from "react";
import { Play, RotateCw, ScrollText, Square, X } from "lucide-react";
import { Button, Dot, DotTone, IconButton, useCopied } from "./ui";

export type LlamaStatus = "stopped" | "starting" | "running" | "error";

export type LogEntry = {
  stream: "stdout" | "stderr" | "system";
  line: string;
};

const STATUS: Record<LlamaStatus, { tone: DotTone; text: string }> = {
  running: { tone: "ok", text: "Server running" },
  starting: { tone: "hot", text: "Server starting" },
  stopped: { tone: "off", text: "Server stopped" },
  error: { tone: "bad", text: "Server error" },
};

function lineClass(entry: LogEntry): string {
  if (entry.stream === "system") return "text-cool";
  if (/\b(error|err|failed|fatal|panic|oom)\b/i.test(entry.line)) return "text-bad";
  // llama-server writes ordinary output to stderr, so only the text marks a warning
  if (/\b(warn|warning|deprecated)\b/i.test(entry.line)) return "text-hot";
  return "";
}

function LogDrawer({
  logs,
  onClear,
  onClose,
}: {
  logs: LogEntry[];
  onClear: () => void;
  onClose: () => void;
}) {
  const [copied, copy] = useCopied();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [logs]);

  return (
    <section
      aria-label="Server log"
      className="flex h-[min(18rem,40vh)] shrink-0 flex-col border-t border-line bg-well"
    >
      <div className="flex h-10 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 className="flex-1 text-sm font-semibold">Server log</h2>
        <Button
          variant="ghost"
          disabled={logs.length === 0}
          onClick={() => copy(logs.map((l) => `[${l.stream}] ${l.line}`).join("\n"))}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="ghost" disabled={logs.length === 0} onClick={onClear}>
          Clear
        </Button>
        <IconButton icon={X} label="Close log" onClick={onClose} />
      </div>
      <div
        ref={scrollRef}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 font-mono text-xs leading-relaxed"
      >
        {logs.length === 0 ? (
          <p className="text-dim">Output from llama-server appears here once it starts.</p>
        ) : (
          logs.map((entry, i) => (
            <div key={i} className={`break-words whitespace-pre-wrap ${lineClass(entry)}`}>
              {entry.line}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

/** The one place to see and control llama-server, on every screen. */
export function ServerBar({
  status,
  pid,
  port,
  error,
  busy,
  isDirty,
  logs,
  logOpen,
  onToggleLog,
  onStart,
  onStop,
  onRestart,
  onClearLogs,
}: {
  status: LlamaStatus;
  pid: number | null;
  port: number;
  error: string | null;
  busy: boolean;
  isDirty: boolean;
  logs: LogEntry[];
  logOpen: boolean;
  onToggleLog: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onClearLogs: () => void;
}) {
  const active = status === "running" || status === "starting";
  const { tone, text } = STATUS[status];

  return (
    <>
      {logOpen && <LogDrawer logs={logs} onClear={onClearLogs} onClose={onToggleLog} />}
      <footer className="flex h-11 shrink-0 items-center gap-2 border-t border-line bg-panel pr-2 pl-4 text-sm">
        <Dot tone={tone} />
        <span role="status" className="shrink-0">
          {text}
        </span>
        <span
          className={`min-w-0 flex-1 truncate ${error ? "text-bad" : isDirty ? "text-straw-ink" : "text-dim"}`}
          title={error ?? undefined}
        >
          {error ??
            (isDirty
              ? "Settings changed. Restart to apply them."
              : active
                ? `Port ${port}${pid ? `, process ${pid}` : ""}`
                : "")}
        </span>
        <Button
          variant="ghost"
          icon={ScrollText}
          aria-expanded={logOpen}
          onClick={onToggleLog}
        >
          Log
        </Button>
        {isDirty && (
          <Button variant="primary" icon={RotateCw} disabled={busy} onClick={onRestart}>
            Restart
          </Button>
        )}
        {active ? (
          <Button icon={Square} onClick={onStop}>
            Stop server
          </Button>
        ) : (
          <Button variant="primary" icon={Play} disabled={busy} onClick={onStart}>
            Start server
          </Button>
        )}
      </footer>
    </>
  );
}
