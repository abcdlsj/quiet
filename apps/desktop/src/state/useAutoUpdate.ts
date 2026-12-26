import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { APP_VERSION } from "../appMeta";
import type { UpdateStatus } from "../types";
import { openLink } from "../utils/links";
import type { FlushRegistry } from "./updateHandoff";

const SMART_AUTO_RESTART_WINDOW_MS = 8_000;
const RECENT_INPUT_GUARD_MS = 2_000;

const INITIAL_STATUS: UpdateStatus = {
  current: APP_VERSION,
  available: false,
  state: "idle",
  progress: 0,
  can_apply: false,
};

interface UseAutoUpdateOptions {
  registry: FlushRegistry;
  captureRootState: () => Record<string, unknown>;
  onToast?: (message: string) => void;
}

export function useAutoUpdate({
  registry,
  captureRootState,
  onToast,
}: UseAutoUpdateOptions) {
  const [status, setStatus] = useState<UpdateStatus>(INITIAL_STATUS);
  const [flushing, setFlushing] = useState(false);

  const clickedAtRef = useRef<number | null>(null);
  // The download command replies with the status from when it started, and
  // progress events can arrive before that reply. Applying it after them would
  // pull the pill back to 0% (or back to "downloading" after it finished).
  const statusEventsRef = useRef(0);
  const lastInputAtRef = useRef<number>(0);
  const committingRef = useRef(false);
  const lastErrRef = useRef<string | undefined>(undefined);
  const captureRootRef = useRef(captureRootState);
  captureRootRef.current = captureRootState;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  // Track recent keystrokes so a slow download never rips focus away mid-sentence.
  useEffect(() => {
    const markInput = () => {
      lastInputAtRef.current = Date.now();
    };
    window.addEventListener("keydown", markInput, true);
    return () => window.removeEventListener("keydown", markInput, true);
  }, []);

  const commitRestart = useCallback(async () => {
    if (committingRef.current) return;
    committingRef.current = true;
    setFlushing(true);
    try {
      await registry.flushAll();
      const snapshot = {
        ...captureRootRef.current(),
        ...registry.captureAll(),
      };
      await api.updaterCommitRestart(snapshot);
    } catch (err) {
      committingRef.current = false;
      setFlushing(false);
      onToastRef.current?.(`Update paused to protect unsaved edits: ${String(err)}`);
    }
  }, [registry]);

  useEffect(() => {
    if (typeof api.updaterGetStatus !== "function") return;
    let active = true;
    let unlisten: (() => void) | undefined;

    const handleUpdate = (next: UpdateStatus) => {
      if (!active) return;
      statusEventsRef.current += 1;
      setStatus(next);

      if (next.state === "error" && next.error && next.error !== lastErrRef.current) {
        lastErrRef.current = next.error;
        onToastRef.current?.(`Update failed: ${next.error}`);
      } else if (next.state !== "error") {
        lastErrRef.current = undefined;
      }

      if (next.state === "ready_to_restart" && !committingRef.current) {
        const clickedAt = clickedAtRef.current;
        const withinWindow =
          clickedAt !== null && Date.now() - clickedAt <= SMART_AUTO_RESTART_WINDOW_MS;
        const recentlyTyped = Date.now() - lastInputAtRef.current < RECENT_INPUT_GUARD_MS;
        const blocking = registry.getBlockingReasons();

        if (withinWindow && !recentlyTyped && blocking.length === 0) {
          clickedAtRef.current = null;
          void commitRestart();
        }
      }
    };

    api
      .updaterGetStatus()
      .then(handleUpdate)
      .catch(() => {});

    api
      .onUpdaterStatus(handleUpdate)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [commitRestart, registry]);

  const triggerUpdate = useCallback(async () => {
    if (flushing || status.state === "downloading" || status.state === "verifying" || status.state === "installing") {
      return;
    }

    if (status.state === "ready_to_restart") {
      const blocking = registry.getBlockingReasons();
      if (blocking.length > 0) {
        onToastRef.current?.(`Waiting before restart: ${blocking[0]}`);
        return;
      }
      await commitRestart();
      return;
    }

    if (!status.available) return;

    if (!status.can_apply) {
      if (status.release_url) {
        openLink(status.release_url);
      }
      return;
    }

    clickedAtRef.current = Date.now();
    try {
      const events = statusEventsRef.current;
      const next = await api.updaterDownloadUpdate();
      if (statusEventsRef.current === events) setStatus(next);
    } catch (err) {
      clickedAtRef.current = null;
      onToastRef.current?.(`Update failed: ${String(err)}`);
    }
  }, [commitRestart, flushing, registry, status]);

  const checkNow = useCallback(async () => {
    if (typeof api.updaterCheckNow !== "function") return;
    try {
      const next = await api.updaterCheckNow();
      setStatus(next);
    } catch (err) {
      onToastRef.current?.(`Couldn't check for updates: ${String(err)}`);
    }
  }, []);

  const effectiveStatus: UpdateStatus = flushing
    ? { ...status, state: "flushing" }
    : status;

  return {
    status: effectiveStatus,
    triggerUpdate,
    checkNow,
  };
}
