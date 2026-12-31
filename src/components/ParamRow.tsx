import { CSSProperties, useEffect, useState } from "react";
import { LlamaParamDef, ParamValue } from "../config/llamaParams";
import { PathInput } from "./PathInput";
import { SelectMenu } from "./SelectMenu";
import { inputClass, Switch } from "./ui";

/** Lets you clear and retype; only valid numbers are reported, blur restores the rest. */
function NumberInput({
  id,
  def,
  value,
  onChange,
}: {
  id: string;
  def: LlamaParamDef;
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((prev) =>
      prev.trim() !== "" && Number(prev) === value ? prev : String(value),
    );
  }, [value]);

  return (
    <input
      id={id}
      type="number"
      min={def.min}
      max={def.max}
      step={def.step}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => setText(String(value))}
      className={`${inputClass} h-9 font-mono`}
    />
  );
}

export function ParamRow({
  idPrefix,
  def,
  value,
  slider = false,
  onChange,
}: {
  idPrefix: string;
  def: LlamaParamDef;
  value: ParamValue;
  slider?: boolean;
  onChange: (value: ParamValue) => void;
}) {
  const id = `${idPrefix}-${def.key}`;
  const min = def.min ?? 0;
  const max = def.max ?? 100;
  const clamped = Math.min(max, Math.max(min, Number(value)));
  const isFolder = def.key.endsWith("_dir"); // paths need the full row

  return (
    <div className={`grid items-start gap-x-8 gap-y-2 py-3.5 ${isFolder ? "" : "@xl:grid-cols-[1fr_15rem]"}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <label htmlFor={id} className="text-sm font-semibold">
            {def.label}
          </label>
          <code className="text-xs text-dim">{def.flag}</code>
        </div>
        <p className="mt-0.5 max-w-[60ch] text-xs text-dim">{def.description}</p>
      </div>

      {def.type === "select" ? (
        <SelectMenu
          id={id}
          value={String(value)}
          options={def.options ?? []}
          onChange={onChange}
        />
      ) : def.type === "boolean" ? (
        <Switch
          checked={Boolean(value)}
          onChange={() => onChange(!value)}
          label={def.label}
        />
      ) : def.type === "number" ? (
        <div className="flex items-center gap-3">
          {slider && (
            <input
              type="range"
              aria-label={`${def.label} slider`}
              min={min}
              max={max}
              step={def.step ?? 1}
              value={clamped}
              style={
                {
                  "--value": `${((clamped - min) / (max - min || 1)) * 100}%`,
                } as CSSProperties
              }
              onChange={(e) => onChange(Number(e.target.value))}
              className="min-w-0 flex-1 cursor-pointer"
            />
          )}
          <div className={slider ? "w-24 shrink-0" : "w-full"}>
            <NumberInput
              id={id}
              def={def}
              value={Number(value)}
              onChange={onChange}
            />
          </div>
        </div>
      ) : isFolder ? (
        <PathInput
          id={id}
          kind="folder"
          label={def.label}
          value={String(value)}
          onChange={onChange}
        />
      ) : (
        <input
          id={id}
          type="text"
          spellCheck={false}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.key === "stop" ? "e.g. <|eot_id|>, </s>" : undefined}
          className={`${inputClass} h-9 font-mono`}
        />
      )}
    </div>
  );
}
