import { useEffect, useRef, useState } from "react";
import { ChatMessage } from "../db/chat";

type ContextRingPopoverProps = {
  ctxSize: number;
  systemPrompt: string;
  messages: ChatMessage[];
  streamingText: string | null;
};

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function ContextRingPopover({
  ctxSize,
  systemPrompt,
  messages,
  streamingText,
}: ContextRingPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const safeCtx = Math.max(1, ctxSize);
  const estSystemTokens = estimateTokens(systemPrompt);
  const estMessagesTokens =
    messages.reduce((sum, m) => sum + estimateTokens(m.content), 0) +
    estimateTokens(streamingText ?? "");

  // Prefer actual token usage from the latest assistant message metrics when present.
  let latestMeasuredTotal = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const metrics = messages[i].metrics;
    if (metrics) {
      if (typeof metrics.total_tokens === "number" && metrics.total_tokens > 0) {
        latestMeasuredTotal = metrics.total_tokens;
        break;
      }
      const p = metrics.prompt_tokens ?? 0;
      const c = metrics.completion_tokens ?? 0;
      if (p + c > 0) {
        latestMeasuredTotal = p + c;
        break;
      }
    }
  }

  const estTotal = estSystemTokens + estMessagesTokens;
  const usedTokens =
    latestMeasuredTotal > 0
      ? latestMeasuredTotal + estimateTokens(streamingText ?? "")
      : estTotal;
  const remainingTokens = Math.max(0, safeCtx - usedTokens);
  const pct = Math.min(100, (usedTokens / safeCtx) * 100);

  // Average prefill and decode speeds across assistant messages with timings.
  const prefillSpeeds: number[] = [];
  const decodeSpeeds: number[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !m.metrics) continue;
    if (
      typeof m.metrics.prompt_per_second === "number" &&
      m.metrics.prompt_per_second > 0
    ) {
      prefillSpeeds.push(m.metrics.prompt_per_second);
    }
    if (
      typeof m.metrics.tokens_per_second === "number" &&
      m.metrics.tokens_per_second > 0
    ) {
      decodeSpeeds.push(m.metrics.tokens_per_second);
    }
  }

  const avgPrefill =
    prefillSpeeds.length > 0
      ? prefillSpeeds.reduce((a, b) => a + b, 0) / prefillSpeeds.length
      : null;
  const avgDecode =
    decodeSpeeds.length > 0
      ? decodeSpeeds.reduce((a, b) => a + b, 0) / decodeSpeeds.length
      : null;

  // Breakdown percentages scaled to ctx_size
  const sysPct = Math.min(100, (estSystemTokens / safeCtx) * 100);
  const msgPct = Math.min(
    Math.max(0, pct - sysPct),
    Math.max(0, 100 - sysPct),
  );
  const freePct = Math.max(0, 100 - sysPct - msgPct);

  // SVG circular progress ring geometry
  const radius = 12;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (pct / 100) * circumference;
  const ringColor =
    pct >= 90 ? "stroke-red-400" : pct >= 70 ? "stroke-amber-400" : "stroke-emerald-400";

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Context usage: ${usedTokens.toLocaleString()} / ${safeCtx.toLocaleString()} tokens (${pct.toFixed(0)}%)`}
        className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.09] cursor-pointer transition-all active:scale-[0.97] shrink-0"
      >
        <svg className="h-6 w-6 -rotate-90" viewBox="0 0 32 32">
          <circle
            cx="16"
            cy="16"
            r={radius}
            fill="none"
            strokeWidth="3"
            className="stroke-zinc-700"
          />
          <circle
            cx="16"
            cy="16"
            r={radius}
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className={`${ringColor} transition-all`}
          />
        </svg>
      </button>

      {open && (
        <div className="glass-popover animate-popover-in absolute bottom-full right-0 mb-2 z-50 w-72 rounded-xl p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-100">
              Context Usage
            </span>
            <span className="text-xs font-mono text-zinc-300">
              {pct.toFixed(1)}%
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800 flex">
              <div
                className="bg-sky-400 h-full transition-all"
                style={{ width: `${sysPct}%` }}
                title={`System prompt (~${estSystemTokens} tok)`}
              />
              <div
                className="bg-emerald-400 h-full transition-all"
                style={{ width: `${msgPct}%` }}
                title={`Messages (~${Math.max(0, usedTokens - estSystemTokens)} tok)`}
              />
              <div
                className="bg-zinc-700/40 h-full"
                style={{ width: `${freePct}%` }}
              />
            </div>

            <div className="flex justify-between text-[10px] font-mono text-zinc-400">
              <span>{usedTokens.toLocaleString()} used</span>
              <span>{remainingTokens.toLocaleString()} free</span>
            </div>

            <div className="flex items-center gap-3 text-[10px] text-zinc-400 pt-0.5">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-sky-400" />
                System (~{estSystemTokens})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Messages
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-zinc-700" />
                Free
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-2.5 text-[11px]">
            <div className="rounded-lg bg-black/35 border border-white/[0.07] p-2">
              <div className="text-[10px] text-zinc-500">Avg Prefill</div>
              <div className="font-mono text-zinc-100 mt-0.5">
                {avgPrefill !== null ? `${avgPrefill.toFixed(1)} tk/s` : "—"}
              </div>
            </div>
            <div className="rounded-lg bg-black/35 border border-white/[0.07] p-2">
              <div className="text-[10px] text-zinc-500">Avg Decode</div>
              <div className="font-mono text-zinc-100 mt-0.5">
                {avgDecode !== null ? `${avgDecode.toFixed(1)} tk/s` : "—"}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
