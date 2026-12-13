import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactElement, ReactNode } from "react";

import { lazyFeature } from "../lazy-feature";
import type { ToastShown } from "./toast-view";

// With the shell, not the lazy view: the service-worker update prompt (`sw/register.ts`) uses these classes too.
import "../styles/components/toast.css";

/** How long a toast stays (handoff, Toast): 4 s, 6 s with Undo; "Change undone" is the view's (`toast-view.tsx`). */
const PLAIN_MS = 4000;
const UNDO_MS = 6000;

type ToastTone = ToastShown["tone"];

interface ToastOptions {
  /** Fixed catalogue text. Never an error message or anything that can carry a position. */
  readonly text: string;
  /** `error` is announced through the shell's assertive region, the default through the polite one. */
  readonly tone?: ToastTone;
  /** Reverts the change. Run at most once; the toast is then replaced by "Change undone". */
  readonly undo?: () => void;
}

export interface ToastApi {
  /** Shows a toast, replacing the one on screen: never two at once. */
  readonly show: (options: ToastOptions) => void;
  /** Starts closing the toast on screen, if any. */
  readonly dismiss: () => void;
}

/** What the region and the view read: the toast on screen and the provider's actions. */
interface ToastState {
  readonly current: ToastShown | null;
  readonly show: (options: ToastOptions, ms?: number) => void;
  readonly leave: () => void;
  readonly gone: () => void;
  /** The lazy view has drawn this toast and runs its time from now on. */
  readonly drawn: (id: number) => void;
}

/**
 * Two contexts, so a screen that calls `useToast` is not re-rendered by every toast change: the API (stable for
 * the life of the shell) is what `useToast` returns, and the state (the toast on screen) is read only by
 * `ToastLive` and `ToastRegion`.
 */
const ApiContext = createContext<ToastApi | null>(null);
const StateContext = createContext<ToastState | null>(null);

/** The toast API for a screen. Throws outside `AppShell`, so a misplaced caller fails visibly. */
export function useToast(): ToastApi {
  const api = useContext(ApiContext);
  if (api === null) throw new Error("useToast needs AppShell");
  return api;
}

/** Whether the person asked for reduced motion; the theme button reads it too. */
export const reducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The toast provider (METRO-158): one toast at a time, owned by `AppShell`; the region is `ToastRegion`.
 * "Never two at once" covers provider toasts only. The service-worker update prompt (`sw/register.ts`) is KEPT as
 * its own DOM, not moved onto this provider (it has no timer, an "Updating..." state and must outlive a later
 * toast), and shares the `.toast-region` element with it: React owns only its own child there.
 */
export function ToastProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const [current, setCurrent] = useState<ToastShown | null>(null);
  const seq = useRef(0);

  const show = useCallback((options: ToastOptions, ms?: number): void => {
    seq.current += 1;
    setCurrent({
      id: seq.current,
      text: options.text,
      tone: options.tone ?? "ok",
      undo: options.undo,
      ms: ms ?? (options.undo === undefined ? PLAIN_MS : UNDO_MS),
      leaving: false,
    });
  }, []);
  /**
   * Starts leaving: at once under reduced motion. Only the toast on screen can call it (a replaced toast's timers
   * are cleared when it unmounts), so it needs no id.
   */
  const leave = useCallback((): void => {
    setCurrent((now) => {
      if (now === null || now.leaving) return now;
      return reducedMotion() ? null : { ...now, leaving: true };
    });
  }, []);
  const gone = useCallback((): void => setCurrent(null), []);
  /** The toast the lazy view has drawn; from then on the view runs its time (`toast-view.tsx`). */
  const [viewed, drawn] = useState(0);

  // A toast the view has not drawn (its chunk is loading or failed) still ends after its time.
  useEffect(() => {
    if (current === null || current.id === viewed) return () => {};
    const timer = setTimeout(gone, current.ms);
    return () => clearTimeout(timer);
  }, [current, viewed, gone]);

  const api = useMemo<ToastApi>(() => ({ show, dismiss: leave }), [show, leave]);
  const state = useMemo<ToastState>(
    () => ({ current, show, leave, gone, drawn }),
    [current, show, leave, gone],
  );
  return (
    <ApiContext value={api}>
      <StateContext value={state}>{children}</StateContext>
    </ApiContext>
  );
}

/**
 * The announcement, in two regions that are always in the page, so assistive technology is already watching when
 * text arrives: an `<output>` (implicit `role="status"`, polite) for a toast and an `aria-live="assertive"` region
 * for an error toast (not `role="alert"`, so the page has no empty alert at rest). Both are here, not in the lazy view (planning#185), so a toast is announced before its view
 * has loaded and also when it cannot load. The text is a new element each time, so the same words shown twice are
 * announced twice. The visible copy is `aria-hidden`, so it is not read a second time (the buttons stay in the
 * accessibility tree).
 */
export function ToastLive(): ReactElement {
  const current = useContext(StateContext)?.current;
  const text = current && !current.leaving ? <span key={current.id}>{current.text}</span> : null;
  return (
    <>
      <output className="visually-hidden">{current?.tone === "ok" && text}</output>
      <div className="visually-hidden" aria-live="assertive">
        {current?.tone === "error" && text}
      </div>
    </>
  );
}

/**
 * The visible toast is a deferred shell chunk (planning#185, ADR-0029), fetched with the first toast: silent while
 * it loads (`ToastLive` has already announced the text), and if it cannot be fetched, the fixed failure text as a
 * polite status that takes no focus, as for the map layer (`lazy-feature.tsx`), until the toast's time is up.
 */
const Toast = lazyFeature(() => import("./toast-view"), undefined, null);

/** The content of the shell's toast region: the one toast on screen, if any. */
export function ToastRegion(): ReactElement | null {
  const state = useContext(StateContext);
  if (state === null || state.current === null) return null;
  return <Toast key={state.current.id} toast={state.current} state={state} />;
}
