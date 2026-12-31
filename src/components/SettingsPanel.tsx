import { useState } from "react";
import {
  buildServerArgs,
  isRouterMode,
  ParamValue,
  ParamValues,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { PathKind } from "../lib/pickPath";
import { getTheme, setTheme, ThemeChoice } from "../lib/theme";
import { ParamRow } from "./ParamRow";
import { PathInput } from "./PathInput";
import { TuneSection, TuneSectionProps } from "./TuneSection";
import { SamplingControlsGrid } from "./SamplingControlsGrid";
import { Button, ConfirmButton, Section, Split, useCopied } from "./ui";

type SettingsPanelProps = {
  binaryPath: string;
  modelPath: string;
  serverPort: number;
  serverFlags: ParamValues;
  samplerParams: ParamValues;
  onBinaryPathChange: (value: string) => void;
  onModelPathChange: (value: string) => void;
  onServerFlagChange: (key: string, value: ParamValue) => void;
  onSamplerParamChange: (key: string, value: ParamValue) => void;
  onReset: () => void;
  onOpenSetup: () => void;
  tuning: Omit<TuneSectionProps, "modelsDir" | "modelPath" | "serverFlags">;
};

const RUNTIME_KEYS = ["models_dir", "models_max", "device"];
const COMMON_KEYS = ["ctx_size", "gpu_layers", "reasoning"];

const SECTIONS = [
  ["set-program", "Program and models"],
  ["set-tune", "Auto-tune"],
  ["set-memory", "Memory and speed"],
  ["set-command", "Launch command"],
  ["set-sampling", "Answer style"],
  ["set-appearance", "Appearance"],
  ["set-reset", "Reset"],
  ["set-about", "About"],
];

const THEMES: Array<[ThemeChoice, string]> = [
  ["system", "Match system"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function SettingsPanel({
  binaryPath,
  modelPath,
  serverPort,
  serverFlags,
  samplerParams,
  onBinaryPathChange,
  onModelPathChange,
  onServerFlagChange,
  onSamplerParamChange,
  onReset,
  onOpenSetup,
  tuning,
}: SettingsPanelProps) {
  const [theme, setThemeState] = useState(getTheme);
  const [copied, copy] = useCopied();
  const routerMode = isRouterMode(serverFlags);

  const command = [
    binaryPath.trim() || "llama-server",
    ...(!routerMode && modelPath.trim() ? ["-m", modelPath.trim()] : []),
    "--port",
    String(serverPort),
    ...buildServerArgs(serverFlags),
  ].join(" ");

  const rows = (keep: (key: string) => boolean) =>
    SERVER_STARTUP_PARAMS.filter((p) => keep(p.key)).map((def) => (
      <ParamRow
        key={def.key}
        idPrefix="param"
        def={def}
        value={serverFlags[def.key] ?? def.defaultValue}
        onChange={(v) => onServerFlagChange(def.key, v)}
      />
    ));

  const pathRow = (
    id: string,
    kind: PathKind,
    label: string,
    hint: string,
    value: string,
    placeholder: string,
    onChange: (v: string) => void,
  ) => (
    <div className="py-3.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <p className="mt-0.5 mb-2 text-xs text-dim">{hint}</p>
      <PathInput
        id={id}
        kind={kind}
        label={label}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
      />
    </div>
  );

  return (
    <Split
      title="Settings"
      list={SECTIONS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => document.getElementById(id)?.scrollIntoView({ block: "start" })}
          className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-raised"
        >
          {label}
        </button>
      ))}
    >
      <Section
        id="set-program"
        title="Program and models"
        description="Where llama-server and your models live. Changes here need a server restart."
        action={<Button onClick={onOpenSetup}>Open setup guide</Button>}
      >
        <div className="divide-y divide-line/60">
          {pathRow(
            "binary-path",
            "program",
            "llama-server program",
            "Full path, or just the name if it is on your PATH.",
            binaryPath,
            "~/llama.cpp/build/bin/llama-server",
            onBinaryPathChange,
          )}
          {rows((k) => RUNTIME_KEYS.includes(k))}
          {pathRow(
            "single-model-path",
            "gguf",
            "Single model file",
            routerMode
              ? "Only used when the models folder above is empty."
              : "Required, because the models folder above is empty.",
            modelPath,
            "/path/to/model.gguf",
            onModelPathChange,
          )}
        </div>
      </Section>

      <TuneSection
        {...tuning}
        modelsDir={String(serverFlags.models_dir ?? "")}
        modelPath={modelPath}
        serverFlags={serverFlags}
      />

      <Section
        id="set-memory"
        title="Memory and speed"
        description="How the server uses your GPU and memory. Changes here need a server restart."
      >
        <div className="divide-y divide-line/60">{rows((k) => COMMON_KEYS.includes(k))}</div>
        <details className="mt-3">
          <summary className="w-fit rounded text-sm font-semibold text-straw-ink">
            Advanced startup flags
          </summary>
          <div className="mt-1 divide-y divide-line/60">
            {rows((k) => !RUNTIME_KEYS.includes(k) && !COMMON_KEYS.includes(k))}
          </div>
        </details>
      </Section>

      <Section
        id="set-command"
        title="Launch command"
        description="What llama-forge runs when you start the server."
        action={
          <Button onClick={() => copy(command)}>{copied ? "Copied" : "Copy command"}</Button>
        }
      >
        <pre className="rounded-md border border-line bg-well p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
          {command}
        </pre>
      </Section>

      <Section
        id="set-sampling"
        title="Answer style"
        description="How the model picks words. Applies to your next message, no restart needed. A persona can override these."
      >
        <SamplingControlsGrid
          idPrefix="sampler"
          values={samplerParams}
          onChange={onSamplerParamChange}
        />
      </Section>

      <Section id="set-appearance" title="Appearance">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Theme</legend>
          {THEMES.map(([value, label]) => (
            <label
              key={value}
              className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-line px-3 text-sm has-checked:border-straw-ink has-checked:bg-straw-soft has-focus-visible:outline-2 has-focus-visible:outline-straw-ink"
            >
              <input
                type="radio"
                name="theme"
                checked={theme === value}
                onChange={() => {
                  setTheme(value);
                  setThemeState(value);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </Section>

      <Section
        id="set-reset"
        title="Reset"
        description="Puts paths, server flags and answer style back to their defaults and stops using the current persona. Your chats, saved personas, skills, tools and theme stay."
        action={
          <ConfirmButton
            label="Reset to defaults"
            confirmLabel="Reset settings?"
            onConfirm={onReset}
          />
        }
      >
        {null}
      </Section>

      <Section id="set-about" title="About">
        <p className="max-w-[60ch] text-sm text-dim">
          llama-forge 0.1.0, MIT licensed. Built by watch-r in collaboration with Gemini (agy)
          and Claude (Claude Code). Your chats and settings stay on this computer, with no telemetry.
        </p>
      </Section>
    </Split>
  );
}
