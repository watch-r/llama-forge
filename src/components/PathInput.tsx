import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { PathKind, pickPath } from "../lib/pickPath";
import { Button, inputClass } from "./ui";

/** Opens the system dialog and reports the chosen path. */
export function BrowseButton({
  kind,
  current,
  label,
  className,
  onPick,
}: {
  kind: PathKind;
  current: string;
  label: string;
  className?: string;
  onPick: (path: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const browse = async () => {
    setOpen(true);
    setError(null);
    try {
      const path = await pickPath(kind, current);
      if (path) onPick(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpen(false);
    }
  };

  return (
    <>
      <Button
        icon={FolderOpen}
        aria-label={label}
        className={className}
        disabled={open}
        onClick={() => void browse()}
      >
        Browse
      </Button>
      {error && (
        <p role="alert" className="basis-full text-xs text-bad">
          The file dialog could not open. Type the path instead. ({error})
        </p>
      )}
    </>
  );
}

/** A path you can type or pick. */
export function PathInput({
  id,
  kind,
  label,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  kind: PathKind;
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <div className="min-w-0 flex-1">
        <input
          id={id}
          type="text"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputClass} h-9 font-mono`}
        />
      </div>
      <BrowseButton
        kind={kind}
        current={value}
        label={`Browse for ${label}`}
        className="h-9"
        onPick={onChange}
      />
    </div>
  );
}
