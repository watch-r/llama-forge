import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, ExternalLink } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { PathKind } from "../lib/pickPath";
import { PathInput } from "./PathInput";
import { Button } from "./ui";

type SetupCheck = {
  program: string | null;
  models: number | null;
  suggested_program: string | null;
  suggested_models_dir: string | null;
};

type SetupScreenProps = {
  binaryPath: string;
  modelsDir: string;
  serverRunning: boolean;
  busy: boolean;
  onBinaryPathChange: (value: string) => void;
  onModelsDirChange: (value: string) => void;
  onFinish: () => void;
  onSkip: () => void;
};

const INSTALL_URL = "https://github.com/ggml-org/llama.cpp/blob/master/docs/install.md";
const MODELS_URL = "https://huggingface.co/models?library=gguf&pipeline_tag=text-generation";

export function SetupScreen({
  binaryPath,
  modelsDir,
  serverRunning,
  busy,
  onBinaryPathChange,
  onModelsDirChange,
  onFinish,
  onSkip,
}: SetupScreenProps) {
  const [check, setCheck] = useState<SetupCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  // Suggestions fill a field by themselves only until the user edits it
  const touched = useRef({ program: false, models: false });

  const run = useCallback(async () => {
    const id = ++latest.current;
    try {
      const result = await invoke<SetupCheck>("check_setup", { binaryPath, modelsDir });
      if (id !== latest.current) return;
      setCheck(result);
      setError(null);
      if (!result.program && result.suggested_program && !touched.current.program) {
        onBinaryPathChange(result.suggested_program);
      }
      if (!result.models && result.suggested_models_dir && !touched.current.models) {
        onModelsDirChange(result.suggested_models_dir);
      }
    } catch (err) {
      if (id === latest.current) setError(err instanceof Error ? err.message : String(err));
    }
    // The change handlers only set state, so a new identity needs no new check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binaryPath, modelsDir]);

  // Check while typing, and again on return from installing or downloading
  useEffect(() => {
    setCheck(null);
    const timer = window.setTimeout(() => void run(), 200);
    const onFocus = () => void run();
    window.addEventListener("focus", onFocus);
    return () => {
      latest.current++;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [run]);

  const programOk = Boolean(check?.program);
  const modelsOk = (check?.models ?? 0) > 0;

  const changeProgram = (value: string) => {
    touched.current.program = true;
    onBinaryPathChange(value);
  };
  const changeModels = (value: string) => {
    touched.current.models = true;
    onModelsDirChange(value);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6">
      <div className="mx-auto max-w-[40rem] py-10">
        <h1 className="text-xl font-semibold text-balance">Set up llama-forge</h1>
        <p className="mt-1 text-sm text-dim">
          It needs two things on this computer: the program that runs models, and a model
          to run. Models run here, not in the cloud.
        </p>

        <ol className="mt-8 divide-y divide-line border-y border-line">
          <Step
            id="setup-program"
            title="The llama-server program"
            kind="program"
            value={binaryPath}
            onChange={changeProgram}
            checking={!check && !error}
            ok={programOk}
            status={
              programOk ? `Found at ${check?.program}` : "No program found at this path."
            }
            suggestion={programOk ? null : (check?.suggested_program ?? null)}
          >
            llama-server is part of llama.cpp, which is free. Install a recent version, then
            come back here.
            <HelpLink url={INSTALL_URL}>How to install llama.cpp</HelpLink>
          </Step>

          <Step
            id="setup-models"
            title="A folder with models"
            kind="folder"
            value={modelsDir}
            onChange={changeModels}
            checking={!check && !error}
            ok={modelsOk}
            status={
              modelsOk
                ? `${check?.models} ${check?.models === 1 ? "model" : "models"} found`
                : check?.models === 0
                  ? "This folder has no .gguf models."
                  : "This folder does not exist or cannot be opened."
            }
            suggestion={modelsOk ? null : (check?.suggested_models_dir ?? null)}
          >
            Models are .gguf files. For a first try, pick one with 4B and Q4_K_M in its
            name: it is about 3 GB and runs on most computers. Save it in this folder.
            <HelpLink url={MODELS_URL}>Find models on Hugging Face</HelpLink>
          </Step>
        </ol>

        {error && (
          <p role="alert" className="mt-4 text-sm text-bad">
            The check could not run. You can skip setup and use Settings instead. ({error})
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            className="h-9"
            disabled={busy || !programOk || !modelsOk}
            onClick={onFinish}
          >
            {serverRunning ? "Restart server and chat" : "Start server and chat"}
          </Button>
          <Button variant="ghost" className="h-9" onClick={onSkip}>
            Skip setup
          </Button>
        </div>
        <p className="mt-3 text-xs text-dim">
          You can change both later, or open this guide again, in Settings.
        </p>
      </div>
    </div>
  );
}

function Step({
  id,
  title,
  kind,
  value,
  onChange,
  checking,
  ok,
  status,
  suggestion,
  children,
}: {
  id: string;
  title: string;
  kind: PathKind;
  value: string;
  onChange: (value: string) => void;
  checking: boolean;
  ok: boolean;
  status: string;
  suggestion: string | null;
  children: ReactNode;
}) {
  const Icon = ok ? CircleCheck : CircleAlert;
  return (
    <li className="space-y-2.5 py-5">
      <label htmlFor={id} className="block text-base font-semibold">
        {title}
      </label>
      <PathInput id={id} kind={kind} label={title} value={value} onChange={onChange} />
      <div role="status" className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {checking ? (
          <span className="text-dim">Checking</span>
        ) : (
          <span
            className={`flex min-w-0 items-center gap-1.5 break-all ${ok ? "text-ok" : "text-hot"}`}
          >
            <Icon size={16} aria-hidden className="shrink-0" />
            {status}
          </span>
        )}
        {!checking && suggestion && suggestion !== value && (
          <Button onClick={() => onChange(suggestion)}>Use {suggestion}</Button>
        )}
      </div>
      {!checking && !ok && <p className="max-w-[60ch] text-sm text-dim">{children}</p>}
    </li>
  );
}

function HelpLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => void openUrl(url)}
      className="mt-1 flex w-fit items-center gap-1 rounded text-straw-ink underline underline-offset-2"
    >
      {children}
      <ExternalLink size={13} aria-hidden />
    </button>
  );
}
