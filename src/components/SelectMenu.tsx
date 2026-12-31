import { useEffect, useRef, useState } from "react";

export type SelectMenuOption = {
  label: string;
  value: string;
};

type SelectMenuProps = {
  id?: string;
  value: string;
  options: SelectMenuOption[];
  placeholder?: string;
  onChange: (value: string) => void;
  className?: string;
};

export function SelectMenu({
  id,
  value,
  options,
  placeholder = "Select...",
  onChange,
  className = "",
}: SelectMenuProps) {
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

  const selected = options.find((opt) => opt.value === value);
  const displayLabel = selected?.label ?? (value || placeholder);

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full h-9 px-3 rounded-lg bg-[#0d1015] border border-white/15 text-sm text-zinc-100 flex items-center justify-between gap-2 hover:border-white/25 focus:border-emerald-400/50 focus:outline-none cursor-pointer transition-colors"
      >
        <span className="truncate text-left">{displayLabel}</span>
        <svg
          className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <ul
          role="listbox"
          className="animate-popover-in absolute left-0 right-0 top-full mt-1 z-50 bg-[#14181f] border border-white/15 rounded-lg shadow-xl py-1 max-h-60 overflow-y-auto"
          style={{ transformOrigin: "top center" }}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={active}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    active
                      ? "bg-emerald-500/15 text-emerald-200 font-medium"
                      : "text-zinc-200 hover:bg-white/[0.08] hover:text-white"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
