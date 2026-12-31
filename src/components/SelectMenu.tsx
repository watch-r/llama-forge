import { ChevronDown } from "lucide-react";
import { inputClass } from "./ui";

export type SelectMenuOption = {
  label: string;
  value: string;
};

type SelectMenuProps = {
  id?: string;
  value: string;
  options: SelectMenuOption[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

export function SelectMenu({
  id,
  value,
  options,
  placeholder = "Select",
  disabled,
  onChange,
}: SelectMenuProps) {
  const known = options.some((o) => o.value === value);
  return (
    <div className="relative">
      <select
        id={id}
        disabled={disabled}
        value={known ? value : ""}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass} h-9 appearance-none truncate pr-8`}
      >
        {!known && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={15}
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-dim"
      />
    </div>
  );
}
