import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildServerArgs,
  isRouterMode,
  LlamaParamDef,
  ParamValue,
  ParamValues,
  SERVER_STARTUP_PARAMS,
} from "../config/llamaParams";
import { SamplingControlsGrid } from "./SamplingControlsGrid";
import { SelectMenu } from "./SelectMenu";

type LlamaStatus = "stopped" | "starting" | "running" | "error";

export type LogEntry = {
  stream: "stdout" | "stderr" | "system";
  line: string;
};

type SettingsPanelProps = {
  binaryPath: string;
  modelPath: string;
  serverPort: number;
  serverStatus: LlamaStatus;
  serverPid: number | null;
  serverError: string | null;
  serverBusy: boolean;
  serverFlags: ParamValues;
  samplerParams: ParamValues;
  isDirty: boolean;
  logs: LogEntry[];
  onBinaryPathChange: (value: string) => void;
  onModelPathChange: (value: string) => void;
  onServerFlagChange: (key: string, value: ParamValue) => void;
  onSamplerParamChange: (key: string, value: ParamValue) => void;
  onStartServer: () => void;
  onStopServer: () => void;
  onRestartServer: () => void;
  onClearLogs: () => void;
};

const RUNTIME_KEYS = new Set(["models_dir", "models_max", "device"]);

function ParamControl({
  def,
  value,
  onChange,
}: {
  def: LlamaParamDef;
  value: ParamValue;
  onChange: (value: ParamValue) => void;
}) {
  const stringValue =
    value === undefined || value === null || String(value) === ""
      ? String(def.defaultValue)
      : String(value);

  return (
    <div className="p-3.5 rounded-2xl bg-[#161a22] border border-white/[0.06]">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label
          htmlFor={`param-${def.key}`}
          className="text-xs font-medium text-zinc-100 truncate"
        >
          {def.label}
        </label>
        <code className="text-[10px] font-mono text-zinc-400 bg-[#242a36] rounded-full px-2 py-0.5 shrink-0">
          {def.flag}
        </code>
      </div>

      {def.type === "select" && (
        <SelectMenu
          id={`param-${def.key}`}
          value={stringValue}
          options={def.options ?? []}
          onChange={(val) => onChange(val)}
        />
      )}

      {def.type === "number" && (
        <input
          id={`param-${def.key}`}
          type="number"
          value={Number(value)}
          min={def.min}
          max={def.max}
          step={def.step}
          onChange={(e) => {
            const parsed =
              e.target.value === ""
                ? Number(def.defaultValue)
                : Number(e.target.value);
            onChange(
              Number.isFinite(parsed) ? parsed : Number(def.defaultValue),
            );
          }}
          className="w-full h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-sm font-mono text-zinc-100 focus:border-[#7fdcb4] focus:outline-none transition-colors"
        />
      )}

      {def.type === "text" && (
        <input
          id={`param-${def.key}`}
          type="text"
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          className="w-full h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-sm font-mono text-zinc-100 focus:border-[#7fdcb4] focus:outline-none transition-colors"
        />
      )}

      {def.type === "boolean" && (
        <label className="inline-flex h-9 items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            id={`param-${def.key}`}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
            className="h-4 w-4 rounded border-[#3b4250] bg-[#101318] accent-[#7fdcb4]"
          />
          <span>{Boolean(value) ? "Enabled" : "Disabled"}</span>
        </label>
      )}

      <p className="text-[11px] text-zinc-400 leading-snug mt-1.5">
        {def.description}
      </p>
    </div>
  );
}

function logLineClass(entry: LogEntry): string {
  if (entry.stream === "system") return "text-sky-300/90";
  if (/\b(error|err|failed|fatal|panic|oom)\b/i.test(entry.line)) {
    return "text-rose-300/95";
  }
  if (/\b(warn|warning|deprecated)\b/i.test(entry.line) || entry.stream === "stderr") {
    return "text-amber-300/90";
  }
  return "text-zinc-300";
}

export function SettingsPanel({
  binaryPath,
  modelPath,
  serverPort,
  serverStatus,
  serverPid,
  serverError,
  serverBusy,
  serverFlags,
  samplerParams,
  isDirty,
  logs,
  onBinaryPathChange,
  onModelPathChange,
  onServerFlagChange,
  onSamplerParamChange,
  onStartServer,
  onStopServer,
  onRestartServer,
  onClearLogs,
}: SettingsPanelProps) {
  const [autoScroll, setAutoScroll] = useState(true);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [copiedCli, setCopiedCli] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoScroll && consoleOpen) {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, autoScroll, consoleOpen]);

  const routerMode = isRouterMode(serverFlags);
  const runtimeParams = useMemo(
    () => SERVER_STARTUP_PARAMS.filter((p) => RUNTIME_KEYS.has(p.key)),
    [],
  );
  const memoryParams = useMemo(
    () => SERVER_STARTUP_PARAMS.filter((p) => !RUNTIME_KEYS.has(p.key)),
    [],
  );

  const cliPreview = useMemo(() => {
    const args = buildServerArgs(serverFlags);
    const parts = [binaryPath.trim() || "llama-server"];
    if (!routerMode && modelPath.trim()) {
      parts.push("-m", modelPath.trim());
    }
    parts.push("--port", String(serverPort), ...args);
    return parts.join(" ");
  }, [binaryPath, modelPath, serverPort, serverFlags, routerMode]);

  const handleCopyCli = () => {
    void navigator.clipboard?.writeText(cliPreview).then(() => {
      setCopiedCli(true);
      window.setTimeout(() => setCopiedCli(false), 1400);
    });
  };

  const handleCopyLogs = () => {
    const text = logs.map((l) => `[${l.stream}] ${l.line}`).join("\n");
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1400);
    });
  };

  const statusPillClass =
    serverStatus === "running"
      ? "bg-emerald-500/12 text-emerald-300 border-emerald-400/20"
      : serverStatus === "starting"
        ? "bg-amber-500/12 text-amber-300 border-amber-400/20"
        : serverStatus === "error"
          ? "bg-rose-500/12 text-rose-300 border-rose-400/20"
          : "bg-white/[0.06] text-zinc-300 border-white/10";

  const isActive = serverStatus === "running" || serverStatus === "starting";

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sticky top action bar (Material 3 tonal surface) */}
      <div className="shrink-0 border-b border-white/[0.07] bg-[#161a22] px-6 py-3 space-y-2.5 z-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium capitalize ${statusPillClass}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  serverStatus === "running"
                    ? "bg-[#7fdcb4]"
                    : serverStatus === "starting"
                      ? "bg-amber-300 animate-pulse"
                      : serverStatus === "error"
                        ? "bg-rose-400"
                        : "bg-zinc-400"
                }`}
              />
              {serverStatus}
              {serverPid ? ` · PID ${serverPid}` : ""}
            </span>
            <span className="rounded-full border border-white/[0.08] bg-[#242a36] px-2.5 py-0.5 text-[11px] font-mono text-zinc-300">
              :{serverPort}
            </span>
            {routerMode && (
              <span className="rounded-full border border-sky-400/25 bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                Router Mode
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isActive ? (
              <button
                type="button"
                onClick={onStopServer}
                className="rounded-full bg-rose-500/90 px-5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 cursor-pointer transition-all active:scale-[0.97]"
              >
                Stop Server
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartServer}
                disabled={serverBusy}
                className="rounded-full bg-[#7fdcb4] px-5 py-1.5 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer transition-all active:scale-[0.97]"
              >
                Start Server
              </button>
            )}
          </div>
        </div>

        {isDirty && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-amber-200 animate-msg-in"
          >
            <p className="text-xs font-medium">
              Server parameters changed — stop and restart server to apply
            </p>
            <button
              type="button"
              onClick={onRestartServer}
              disabled={serverBusy}
              className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer transition-colors"
            >
              Stop & Restart
            </button>
          </div>
        )}

        {serverError && (
          <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2 text-xs font-mono text-rose-200 break-words">
            {serverError}
          </p>
        )}
      </div>

      {/* Body: Left Control Center + Right Console Rail */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Column */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6 bg-[#101318]">
          <div className="max-w-5xl space-y-5">
          {/* Binary & Runtime Card */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-4">
            <div className="border-b border-white/[0.07] pb-2.5">
              <h2 className="text-sm font-semibold text-zinc-50">
                Binary & Runtime
              </h2>
              <p className="text-xs text-zinc-400">
                Configure the <code className="font-mono text-[#9bf8cf]">llama-server</code> executable, router models directory, and compute device.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="lg:col-span-2 p-3.5 rounded-2xl bg-[#161a22] border border-white/[0.06]">
                <label
                  htmlFor="binary-path"
                  className="text-xs font-medium text-zinc-100 block mb-1.5"
                >
                  llama-server Binary Path
                </label>
                <input
                  id="binary-path"
                  type="text"
                  value={binaryPath}
                  onChange={(e) => onBinaryPathChange(e.target.value)}
                  placeholder="~/llama.cpp/build/bin/llama-server"
                  className="w-full h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-sm font-mono text-zinc-100 focus:border-[#7fdcb4] focus:outline-none"
                />
              </div>

              {runtimeParams.map((def) => (
                <ParamControl
                  key={def.key}
                  def={def}
                  value={serverFlags[def.key] ?? def.defaultValue}
                  onChange={(val) => onServerFlagChange(def.key, val)}
                />
              ))}

              <div className="p-3.5 rounded-2xl bg-[#161a22] border border-white/[0.06]">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="single-model-path"
                    className="text-xs font-medium text-zinc-100 truncate"
                  >
                    Single Model Path (.gguf)
                  </label>
                  <code className="text-[10px] font-mono text-zinc-400 bg-[#242a36] rounded-full px-2 py-0.5 shrink-0">-m</code>
                </div>
                <input
                  id="single-model-path"
                  type="text"
                  value={modelPath}
                  onChange={(e) => onModelPathChange(e.target.value)}
                  placeholder="/path/to/model.gguf"
                  className="w-full h-9 rounded-xl border border-[#3b4250] bg-[#101318] px-3 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                />
                <p className="text-[11px] text-zinc-400 leading-snug mt-1.5">
                  {routerMode
                    ? "Optional in router mode; used only as a fallback model hint."
                    : "Required when --models-dir is empty."}
                </p>
              </div>
            </div>
          </section>

          {/* Memory & Context Card */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2.5">
              <div>
                <h2 className="text-sm font-semibold text-zinc-50">
                  Memory & Context (Group A)
                </h2>
                <p className="text-xs text-zinc-400">
                  2026 llama.cpp startup flags. Changes require stopping and restarting the server.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyCli}
                className="rounded-full border border-[#3b4250] bg-[#242a36] px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-[#2d3442] cursor-pointer transition-all active:scale-[0.97] shrink-0"
              >
                {copiedCli ? "Copied ✓" : "Copy CLI Command"}
              </button>
            </div>

            <div className="rounded-2xl bg-[#101318] border border-white/[0.07] p-3 text-xs font-mono text-[#9bf8cf] break-all">
              {cliPreview}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {memoryParams.map((def) => (
                <ParamControl
                  key={def.key}
                  def={def}
                  value={serverFlags[def.key] ?? def.defaultValue}
                  onChange={(val) => onServerFlagChange(def.key, val)}
                />
              ))}
            </div>
          </section>

          {/* Default Sampling Card (Group B) */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#1c212b] p-5 space-y-4">
            <div className="border-b border-white/[0.07] pb-2.5">
              <h2 className="text-sm font-semibold text-zinc-50">
                Default Sampling (Group B)
              </h2>
              <p className="text-xs text-zinc-400">
                Global defaults sent in{" "}
                <code className="font-mono text-[#9bf8cf]">
                  /v1/chat/completions
                </code>{" "}
                JSON. Applies immediately without restart.
              </p>
            </div>
            <SamplingControlsGrid
              values={samplerParams}
              onChange={onSamplerParamChange}
            />
          </section>

          {/* About & Author Footprint */}
          <section className="rounded-3xl border border-white/[0.07] bg-[#161a22] p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  llama-forge
                </h2>
                <span className="rounded-full bg-[#242a36] px-2 py-0.5 text-[10px] font-mono text-[#9bf8cf]">
                  v0.1.0 · MIT
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Crafted by <span className="text-zinc-200 font-medium">watch-r</span> — vibe-coded & architected in collaboration with Gemini (agy).
              </p>
            </div>
            <span className="text-[11px] font-mono text-zinc-500">
              Local-first · Zero telemetry
            </span>
          </section>
          </div>
        </div>

        {/* Right Console Rail */}
        {consoleOpen ? (
          <aside className="w-[420px] shrink-0 border-l border-white/10 bg-[#0a0c0f] flex flex-col min-h-0 overflow-hidden">
            <div className="shrink-0 border-b border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    serverStatus === "running"
                      ? "bg-emerald-400"
                      : serverStatus === "starting"
                        ? "bg-amber-400 animate-pulse"
                        : serverStatus === "error"
                          ? "bg-rose-400"
                          : "bg-zinc-600"
                  }`}
                />
                <span className="text-xs font-semibold text-zinc-200 truncate">
                  Live Server Logs
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setAutoScroll((v) => !v)}
                  title="Toggle auto-scroll"
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors ${
                    autoScroll
                      ? "border-emerald-400/30 bg-emerald-500/12 text-emerald-300"
                      : "border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.1] cursor-pointer"
                >
                  {copiedLogs ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.1] cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleOpen(false)}
                  title="Collapse console"
                  className="rounded-md px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 cursor-pointer"
                >
                  ›
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed space-y-0.5">
              {logs.length === 0 ? (
                <p className="text-zinc-600">
                  No logs yet. Start llama-server to stream output.
                </p>
              ) : (
                logs.map((entry, idx) => (
                  <div
                    key={idx}
                    className={`break-words whitespace-pre-wrap ${logLineClass(entry)}`}
                  >
                    <span className="text-zinc-600 select-none">
                      [{entry.stream}]{" "}
                    </span>
                    {entry.line}
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </aside>
        ) : (
          <div className="shrink-0 w-10 border-l border-white/10 bg-[#0a0c0f] flex flex-col items-center pt-3">
            <button
              type="button"
              onClick={() => setConsoleOpen(true)}
              title="Expand Live Server Logs"
              className="h-7 w-7 rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1] hover:text-white cursor-pointer flex items-center justify-center text-xs"
            >
              ‹
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
