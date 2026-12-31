import {
  LlamaParamDef,
  ParamValue,
  ParamValues,
  SAMPLING_PARAMS,
} from "../config/llamaParams";

type SamplingControlsGridProps = {
  values: ParamValues;
  onChange: (key: string, value: ParamValue) => void;
};

function getSliderBounds(def: LlamaParamDef): {
  min: number;
  max: number;
  step: number;
} | null {
  if (def.type !== "number") return null;
  if (def.key === "seed") return null; // Seed range is too wide for a slider
  const min = def.min ?? 0;
  const max = def.max ?? 100;
  const step = def.step ?? 1;
  return { min, max, step };
}

export function SamplingControlsGrid({
  values,
  onChange,
}: SamplingControlsGridProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {SAMPLING_PARAMS.map((def) => {
        const value = values[def.key] ?? def.defaultValue;
        const slider = getSliderBounds(def);

        return (
          <div
            key={def.key}
            className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`sampler-${def.key}`}
                className="text-xs font-medium text-zinc-200"
              >
                {def.label}
              </label>
              <code className="text-[10px] font-mono text-zinc-500">
                {def.flag}
              </code>
            </div>

            {def.type === "number" ? (
              <div className="space-y-1.5">
                {slider && (
                  <input
                    type="range"
                    min={slider.min}
                    max={slider.max}
                    step={slider.step}
                    value={Math.min(
                      slider.max,
                      Math.max(slider.min, Number(value)),
                    )}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) onChange(def.key, n);
                    }}
                    className="w-full h-1.5 rounded-lg appearance-none bg-white/10 accent-emerald-400 cursor-pointer"
                  />
                )}
                <input
                  id={`sampler-${def.key}`}
                  type="number"
                  min={def.min}
                  max={def.max}
                  step={def.step}
                  value={Number(value)}
                  onChange={(e) => {
                    const parsed =
                      e.target.value === ""
                        ? Number(def.defaultValue)
                        : Number(e.target.value);
                    onChange(
                      def.key,
                      Number.isFinite(parsed)
                        ? parsed
                        : Number(def.defaultValue),
                    );
                  }}
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs font-mono text-zinc-100 focus:border-emerald-400/50 focus:outline-none"
                />
              </div>
            ) : (
              <input
                id={`sampler-${def.key}`}
                type="text"
                value={String(value)}
                onChange={(e) => onChange(def.key, e.target.value)}
                placeholder="e.g. <|eot_id|>, </s>"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
              />
            )}

            <p className="text-[11px] leading-snug text-zinc-400">
              {def.description}
            </p>
          </div>
        );
      })}
    </div>
  );
}
