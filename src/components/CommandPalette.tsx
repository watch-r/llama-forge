import { useEffect, useMemo, useRef, useState } from "react";

export type Command = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
};

/** Ctrl+K: jump to any model, persona, chat, screen or server action by typing. */
export function CommandPalette({
  commands,
  onClose,
}: {
  commands: Command[];
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return commands
      .filter((c) => {
        const text = `${c.group} ${c.label} ${c.hint ?? ""}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .slice(0, 60);
  }, [commands, query]);
  const selected = Math.min(index, matches.length - 1);

  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Quick switcher"
      onClose={onClose}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className="mx-auto mt-[12vh] w-[min(36rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-line bg-panel text-ink shadow-pop"
    >
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={matches[selected] && `cmd-${matches[selected].id}`}
        aria-label="Search models, personas, chats and actions"
        placeholder="Switch model, persona or chat"
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setIndex((selected + step + matches.length) % Math.max(1, matches.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(matches[selected]);
          }
        }}
        className="h-12 w-full border-b border-line bg-transparent px-4 outline-none"
      />
      <ul id="palette-list" ref={listRef} role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
        {matches.length === 0 && (
          <li className="px-3 py-3 text-sm text-dim">Nothing matches “{query}”.</li>
        )}
        {matches.map((c, i) => (
          <li
            key={c.id}
            id={`cmd-${c.id}`}
            role="option"
            aria-selected={i === selected}
            onMouseMove={() => setIndex(i)}
            onClick={() => run(c)}
            className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm ${
              i === selected ? "bg-raised" : ""
            }`}
          >
            <span className="w-16 shrink-0 text-xs text-dim">{c.group}</span>
            <span className="min-w-0 flex-1 truncate">{c.label}</span>
            {c.hint && <span className="shrink-0 text-xs text-dim">{c.hint}</span>}
          </li>
        ))}
      </ul>
    </dialog>
  );
}
