import { CSSProperties } from "react";
import { ChatMessage } from "../db/chat";
import { Popover } from "./ui";

function estimateTokens(text: string): number {
  return text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
}

function average(values: Array<number | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === "number" && v > 0);
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
}

function Bar({ pct, className }: { pct: number; className: string }) {
  return (
    <span className={`block overflow-hidden rounded-full bg-line ${className}`}>
      <span
        className="temper-fill block h-full"
        style={{ "--fill": `${pct}%` } as CSSProperties}
      />
    </span>
  );
}

/** How much of the model's context is used, on a steel-tempering color scale. */
export function ContextMeter({
  ctxSize,
  systemPrompt,
  messages,
  streamingText,
}: {
  ctxSize: number;
  systemPrompt: string;
  messages: ChatMessage[];
  streamingText: string | null;
}) {
  const total = Math.max(1, ctxSize);
  const system = estimateTokens(systemPrompt);
  const streaming = estimateTokens(streamingText ?? "");

  // Prefer real usage reported with the latest answer over the estimate.
  let measured = 0;
  for (let i = messages.length - 1; i >= 0 && measured === 0; i--) {
    const m = messages[i].metrics;
    if (m) {
      measured =
        m.total_tokens || (m.prompt_tokens ?? 0) + (m.completion_tokens ?? 0);
    }
  }
  const estimated =
    system + messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const used = (measured || estimated) + streaming;
  const pct = Math.min(100, (used / total) * 100);

  const answers = messages.filter((m) => m.role === "assistant");
  const reading = average(answers.map((m) => m.metrics?.prompt_per_second));
  const writing = average(answers.map((m) => m.metrics?.tokens_per_second));

  const rows: Array<[string, string]> = [
    ["Used", `${used.toLocaleString()} tokens`],
    ["Free", `${Math.max(0, total - used).toLocaleString()} tokens`],
    ["System prompt", `about ${system.toLocaleString()} tokens`],
    ["Average reading speed", reading ? `${reading.toFixed(1)} tokens/s` : "No data yet"],
    ["Average writing speed", writing ? `${writing.toFixed(1)} tokens/s` : "No data yet"],
  ];

  return (
    <Popover
      title={`Context used: ${used.toLocaleString()} of ${total.toLocaleString()} tokens`}
      side="bottom"
      align="right"
      width="w-72"
      trigger={
        <>
          <span className="hidden text-dim lg:inline">Context</span>
          <Bar pct={pct} className="h-1.5 w-16 lg:w-24" />
          <span className="w-9 text-right">{pct.toFixed(0)}%</span>
        </>
      }
    >
      {() => (
        <div className="space-y-3 p-3">
          <Bar pct={pct} className="h-2" />
          <dl className="space-y-1.5 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-dim">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {pct >= 80 && (
            <p className="text-xs text-dim">
              Nearly full. Start a new chat, or raise the context size in Settings.
            </p>
          )}
        </div>
      )}
    </Popover>
  );
}
