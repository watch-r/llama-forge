import {
  ParamValue,
  ParamValues,
  SAMPLING_PARAMS,
} from "../config/llamaParams";
import { ParamRow } from "./ParamRow";

export function SamplingControlsGrid({
  idPrefix,
  values,
  onChange,
}: {
  idPrefix: string;
  values: ParamValues;
  onChange: (key: string, value: ParamValue) => void;
}) {
  return (
    <div className="divide-y divide-line/60">
      {SAMPLING_PARAMS.map((def) => (
        <ParamRow
          key={def.key}
          idPrefix={idPrefix}
          def={def}
          value={values[def.key] ?? def.defaultValue}
          // The seed range is far too wide for a slider to be useful
          slider={def.type === "number" && def.key !== "seed"}
          onChange={(v) => onChange(def.key, v)}
        />
      ))}
    </div>
  );
}
