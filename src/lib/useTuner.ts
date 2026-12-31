import { useCallback, useRef, useState } from "react";
import { ParamValues } from "../config/llamaParams";
import {
  cancelTuneTrial,
  Device,
  listTuneDevices,
  ModelFile,
  runTuneTrial,
  Trial,
  tune,
  TuneCancelled,
  TuneOutcome,
} from "./tuner";

export type TunerState = {
  running: boolean;
  model: ModelFile | null;
  devices: Device[];
  trials: Trial[];
  outcome: TuneOutcome | null;
  error: string | null;
};

const IDLE: TunerState = {
  running: false,
  model: null,
  devices: [],
  trials: [],
  outcome: null,
  error: null,
};

/** Lives in App, so a tune goes on while another screen is open. */
export function useTuner() {
  const [state, setState] = useState(IDLE);
  const cancelled = useRef(false);
  const running = useRef(false);
  const update = (patch: Partial<TunerState>) => setState((prev) => ({ ...prev, ...patch }));

  const start = useCallback(
    async (binaryPath: string, model: ModelFile, flags: ParamValues) => {
      if (running.current) return;
      running.current = true;
      cancelled.current = false;
      setState({ ...IDLE, running: true, model });
      try {
        const devices = await listTuneDevices(binaryPath);
        update({ devices });
        const outcome = await tune({
          flags,
          devices,
          run: (f) => runTuneTrial(binaryPath, model, f),
          onTrial: (trials) => update({ trials }),
          isCancelled: () => cancelled.current,
        });
        update({ outcome });
      } catch (err) {
        if (err instanceof TuneCancelled) setState(IDLE);
        else update({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        running.current = false;
        update({ running: false });
      }
    },
    [],
  );

  const cancel = useCallback(() => {
    cancelled.current = true;
    void cancelTuneTrial();
  }, []);

  const reset = useCallback(() => setState(IDLE), []);

  return { ...state, start, cancel, reset };
}

export type Tuner = ReturnType<typeof useTuner>;
