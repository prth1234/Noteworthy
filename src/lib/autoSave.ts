export const AUTO_SAVE_DEBOUNCE_MS = 1500;
export const AUTO_SAVE_MAX_WAIT_MS = 8000;

export interface AutoSaveSchedulerOptions {
  debounceMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface AutoSaveScheduler {
  schedule: () => void;
  cancel: () => void;
  flush: () => void;
  isScheduled: () => boolean;
}

/**
 * Trailing-edge debounce with a bounded maxWait ceiling so rapid continuous
 * typing does not hammer Google Drive on every keystroke, yet prolonged
 * uninterrupted writing still checkpoints to Drive every `maxWaitMs`.
 */
export function createAutoSaveScheduler(
  onFire: () => void,
  opts: AutoSaveSchedulerOptions = {},
): AutoSaveScheduler {
  const debounceMs = opts.debounceMs ?? AUTO_SAVE_DEBOUNCE_MS;
  const maxWaitMs = opts.maxWaitMs ?? AUTO_SAVE_MAX_WAIT_MS;
  const now = opts.now ?? Date.now;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));

  let timer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitStart: number | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    maxWaitStart = null;
  };

  const fire = () => {
    timer = null;
    maxWaitStart = null;
    onFire();
  };

  const schedule = () => {
    const t = now();
    if (maxWaitStart === null) {
      maxWaitStart = t;
    }
    const elapsed = Math.max(0, t - maxWaitStart);
    const delay = Math.max(0, Math.min(debounceMs, maxWaitMs - elapsed));
    if (timer !== null) {
      clearTimer(timer);
    }
    timer = setTimer(fire, delay);
  };

  const flush = () => {
    if (timer === null) return;
    cancel();
    onFire();
  };

  return {
    schedule,
    cancel,
    flush,
    isScheduled: () => timer !== null,
  };
}

/**
 * Only clear a sync-queue entry after upload if its monotonic revision matches
 * the exact revision that was snapshotted when the uploaded payload was read.
 * Any edit arriving mid-upload increments `updatedAt` and stays queued.
 */
export function shouldConfirmSyncedEntry(
  currentEntry: { updatedAt: number } | undefined,
  snapshotUpdatedAt: number | undefined,
): boolean {
  return snapshotUpdatedAt !== undefined && currentEntry?.updatedAt === snapshotUpdatedAt;
}
