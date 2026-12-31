import { useEffect, useRef, useState } from "react";
import {
  REASONING_BUDGET_OPTIONS,
  ReasoningBudgetPreset,
} from "../lib/chatStream";

type ThinkingBudgetPopoverProps = {
  value: ReasoningBudgetPreset;
  onChange: (preset: ReasoningBudgetPreset) => void;
};

export function ThinkingBudgetPopover({
  value,
  onChange,
}: ThinkingBudgetPopoverProps) {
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
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const current =
    REASONING_BUDGET_OPTIONS.find((opt) => opt.value === value) ??
    REASONING_BUDGET_OPTIONS[0];

  const shortLabel =
    current.value === "max"
      ? "Max"
      : current.value === "off"
        ? "Off"
        : current.label;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Reasoning / Thinking Budget"
        className={`inline-flex items-center gap-1.5 h-8 rounded-lg border px-2.5 text-xs transition-all cursor-pointer active:scale-[0.97] shrink-0 ${
          value === "off"
            ? "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
            : "border-sky-400/30 bg-sky-500/12 text-sky-200 hover:bg-sky-500/18"
        }`}
      >
        <svg
          className="h-3.5 w-3.5 shrink-0 opacity-80"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 2a7 7 0 0 0-4 12.74V17a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-2.26A7 7 0 0 0 12 2z" />
          <path d="M9 22h6" />
        </svg>
        <span className="whitespace-nowrap">{shortLabel}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="glass-popover animate-popover-in absolute bottom-full left-0 mb-2 z-50 w-48 rounded-xl p-1.5 space-y-0.5"
        >
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Thinking Budget
          </div>
          {REASONING_BUDGET_OPTIONS.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                role="menuitem"
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                  active
                    ? "bg-emerald-500/15 text-emerald-200 font-medium"
                    : "text-zinc-300 hover:bg-white/[0.07] hover:text-zinc-50"
                }`}
              >
                <span>{opt.value === "max" ? "Max" : opt.label}</span>
                {active && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
