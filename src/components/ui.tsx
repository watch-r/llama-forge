import {
  ButtonHTMLAttributes,
  ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { LucideIcon, Search, Trash2 } from "lucide-react";

const VARIANTS = {
  primary: "bg-straw text-on-straw font-semibold hover:bg-straw-hover",
  secondary: "border border-line bg-raised text-ink hover:border-dim",
  ghost: "text-dim hover:bg-tint hover:text-ink",
  danger: "border border-bad/50 bg-bad-soft text-bad hover:border-bad",
} as const;

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS;
  icon?: LucideIcon;
};

export function Button({
  variant = "secondary",
  icon: Icon,
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {Icon && <Icon size={15} aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-tint hover:text-ink disabled:opacity-45 ${className}`}
      {...rest}
    >
      <Icon size={16} aria-hidden />
    </button>
  );
}

/** Second step of a risky action; leaving or Escape backs out. */
function ConfirmStep({
  label,
  children,
  onConfirm,
  onCancel,
}: {
  label: string;
  children: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Button
      variant="danger"
      autoFocus
      aria-label={`Confirm: ${label}`}
      onBlur={onCancel}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
      onClick={() => {
        onCancel();
        onConfirm();
      }}
    >
      {children}
    </Button>
  );
}

/** Trash button that asks once more before deleting. */
export function DeleteButton({
  label,
  onDelete,
}: {
  label: string;
  onDelete: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return armed ? (
    <ConfirmStep label={label} onConfirm={onDelete} onCancel={() => setArmed(false)}>
      Delete?
    </ConfirmStep>
  ) : (
    <IconButton icon={Trash2} label={label} onClick={() => setArmed(true)} />
  );
}

/** Text button that asks once more before running. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return armed ? (
    <ConfirmStep label={label} onConfirm={onConfirm} onCancel={() => setArmed(false)}>
      {confirmLabel}
    </ConfirmStep>
  ) : (
    <Button onClick={() => setArmed(true)}>{label}</Button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
        checked ? "border-straw bg-straw" : "border-dim bg-transparent"
      }`}
    >
      <span
        className={`absolute top-1/2 left-0.5 h-3.5 w-3.5 -translate-y-1/2 rounded-full transition-transform ${
          checked ? "translate-x-4 bg-on-straw" : "bg-dim"
        }`}
      />
    </button>
  );
}

/** Closes on outside click and Escape, and returns focus to its trigger. */
export function Popover({
  trigger,
  triggerClassName = "",
  title,
  disabled,
  side = "top",
  align = "left",
  width = "w-80",
  onOpen,
  children,
}: {
  trigger: ReactNode;
  triggerClassName?: string;
  title: string;
  disabled?: boolean;
  side?: "top" | "bottom";
  align?: "left" | "right";
  width?: string;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        title={title}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        className={`inline-flex h-8 max-w-full items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors hover:bg-tint disabled:opacity-45 aria-expanded:bg-tint ${triggerClassName}`}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={title}
          className={`pop-in absolute z-40 max-w-[calc(100vw-6rem)] rounded-lg border border-line bg-panel shadow-pop ${width} ${
            side === "top" ? "bottom-full mb-2" : "top-full mt-2"
          } ${align === "left" ? "left-0" : "right-0"}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export const inputClass =
  "w-full rounded-md border border-line bg-well px-2.5 text-sm text-ink transition-colors hover:border-dim focus:border-straw-ink focus:outline-none";

export function Field({
  label,
  hint,
  aside,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  aside?: ReactNode;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-sm font-semibold">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {hint && <p className="text-xs text-dim">{hint}</p>}
    </div>
  );
}

export function Section({
  id,
  title,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6 border-t border-line pt-6 first:border-0 first:pt-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-[65ch] min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && (
            <p className="mt-0.5 text-sm text-dim">{description}</p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Notice({
  tone,
  children,
  action,
}: {
  tone: "bad" | "warn" | "info";
  children: ReactNode;
  action?: ReactNode;
}) {
  const cls = {
    bad: "bg-bad-soft text-bad",
    warn: "bg-straw-soft text-straw-ink",
    info: "bg-raised text-ink",
  }[tone];
  return (
    <div
      role={tone === "info" ? "status" : "alert"}
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md px-3 py-2 text-sm ${cls}`}
    >
      <p className="min-w-0 flex-1 basis-60 break-words">{children}</p>
      {action}
    </div>
  );
}

export type DotTone = "ok" | "hot" | "bad" | "off";

export function Dot({ tone }: { tone: DotTone }) {
  const cls = {
    ok: "bg-ok",
    hot: "bg-hot heating",
    bad: "bg-bad",
    off: "border-[1.5px] border-dim",
  }[tone];
  return <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

/** List on the left, detail on the right: the frame shared by every manager. */
export function Split({
  title,
  search,
  onSearch,
  actions,
  list,
  children,
}: {
  title: string;
  search?: string;
  onSearch?: (value: string) => void;
  actions?: ReactNode;
  list: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-52 shrink-0 flex-col bg-panel lg:w-64">
        <div className="space-y-2.5 p-3">
          <h1 className="px-1 text-base font-semibold">{title}</h1>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          {onSearch && (
            <SearchInput
              value={search ?? ""}
              onChange={onSearch}
              label={`Search ${title.toLowerCase()}`}
            />
          )}
        </div>
        <div className="relative min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {list}
        </div>
      </aside>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="@container mx-auto max-w-3xl space-y-8 px-5 py-6 lg:px-8">
          {children}
        </div>
      </div>
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div className="relative">
      <Search
        size={14}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-dim"
      />
      <input
        type="search"
        aria-label={label}
        placeholder="Search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass} h-8 pl-8`}
      />
    </div>
  );
}

export function ListItem({
  selected,
  title,
  subtitle,
  leading,
  trailing,
  onSelect,
}: {
  selected: boolean;
  title: string;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-1 rounded-md pr-1 transition-colors ${
        selected ? "bg-raised" : "hover:bg-raised/60"
      }`}
    >
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={onSelect}
        title={title}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left"
      >
        {leading}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm ${selected ? "font-semibold" : ""}`}>
            {title}
          </span>
          {subtitle && (
            <span className="block truncate text-xs text-dim">{subtitle}</span>
          )}
        </span>
      </button>
      {trailing}
    </div>
  );
}

/** Wrapper for row actions that appear on hover or keyboard focus. */
export function RowActions({ children }: { children: ReactNode }) {
  return (
    <div className="hidden shrink-0 items-center group-focus-within:flex group-hover:flex">
      {children}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-[46ch] space-y-3 pt-[16vh] text-center">
      <h2 className="text-xl font-semibold text-balance">{title}</h2>
      <p className="text-sm text-dim text-pretty">{children}</p>
      {action && <div className="flex justify-center gap-2 pt-1">{action}</div>}
    </div>
  );
}

export function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    (text) => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      });
    },
  ];
}
