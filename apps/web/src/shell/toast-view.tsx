import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { Icon } from "../icons/Icon";
import { alert } from "../icons/shapes/alert";
import { check } from "../icons/shapes/check";
import { x } from "../icons/shapes/x";

/** The toast on screen, as the provider (`toast.tsx`) keeps it. */
export interface ToastShown {
  readonly id: number;
  readonly text: string;
  readonly tone: "ok" | "error";
  readonly undo: (() => void) | undefined;
  readonly ms: number;
  readonly leaving: boolean;
}

/** The provider's actions the view calls. Typed here, so this chunk imports nothing from `toast.tsx`. */
interface ToastActions {
  readonly show: (options: { readonly text: string }, ms: number) => void;
  readonly leave: () => void;
  readonly gone: () => void;
  /** Tells the provider this view now runs the toast's time (its own fallback then stops). */
  readonly drawn: (id: number) => void;
}

/** The toast's fixed copy (English only), with the view that shows it. */
export const toastCopy = { undo: "Undo", dismiss: "Dismiss", undone: "Change undone" } as const;

/** "Change undone" stays 2.5 s (handoff, Toast); the 4 s and 6 s times are set by the provider. */
const UNDONE_MS = 2500;
/** The leaving fade (toast.css `transition: opacity 180ms`); removal waits for it unless motion is reduced. */
const LEAVE_MS = 180;

/**
 * Keyboard focus was on a toast control that is about to go. The panel's scroll area takes it, except while the
 * sheet peeks: focus entering that content opens a peeking sheet to half (AppShell), which a toast must not do.
 * So at peek the sheet's grip takes it (the handle controls do not open the sheet, ADR-0021). From 768 px the
 * handle is not drawn, so the grip cannot take focus; then the `main` panel does, through a programmatic
 * `tabindex="-1"` (it is outside the scroll area, so it does not open the sheet either).
 */
function handOffFocus(): void {
  const peeking = document.querySelector(".app")?.getAttribute("data-snap") === "peek";
  if (!peeking) {
    document.querySelector<HTMLElement>(".panel__scroll")?.focus();
    return;
  }
  const grip = document.querySelector<HTMLElement>(".panel__grip");
  grip?.focus();
  if (document.activeElement === grip) return;
  const panel = document.querySelector<HTMLElement>("main.panel");
  panel?.setAttribute("tabindex", "-1");
  panel?.focus();
}

/**
 * The visible toast (METRO-158). Its own lazy chunk (planning#185): `ToastRegion` in `toast.tsx` loads it with the
 * first toast, so the first visit carries none of it. It announces nothing itself: `ToastLive` does, at once. Once
 * drawn it runs the toast's time; until then the provider's fallback does (`toast.tsx`).
 */
export default function Toast({
  toast,
  state,
}: {
  readonly toast: ToastShown;
  readonly state: ToastActions;
}): ReactElement {
  const { show, leave, gone, drawn } = state;
  const root = useRef<HTMLDivElement>(null);
  const used = useRef(false);
  const left = useRef(toast.ms);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const { id, leaving } = toast;

  useEffect(() => {
    drawn(id);
  }, [drawn, id]);
  // The timer runs while nothing holds the toast. Pausing banks what is left, leaving resumes with it.
  useEffect(() => {
    if (paused || leaving) return () => {};
    const started = Date.now();
    const timer = setTimeout(() => leave(), left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, leaving, leave]);
  useEffect(() => {
    if (!leaving) return () => {};
    const timer = setTimeout(() => gone(), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, gone]);

  /** The pressed button is about to go; keep keyboard focus in the page, not on the body. */
  const close = (action: () => void): void => {
    const hadFocus = root.current?.contains(document.activeElement) === true;
    action();
    if (hadFocus) handOffFocus();
  };
  const undo = toast.undo;
  return (
    <div
      className="toast"
      ref={root}
      data-tone={toast.tone}
      data-leaving={leaving ? "" : undefined}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <span className="toast__chip" aria-hidden="true">
        <Icon icon={toast.tone === "error" ? alert : check} size={14} />
      </span>
      {/* Announced by the shell's live regions (`ToastLive`), so the copy here is not read a second time. */}
      <span className="toast__text" aria-hidden="true">
        {toast.text}
      </span>
      {undo === undefined ? null : (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            // A double tap presses the same button twice before the screen re-renders: only the first counts.
            if (used.current) return;
            used.current = true;
            close(() => {
              try {
                undo();
              } catch (error) {
                // A callback that throws leaves the change in place: the button must work again.
                used.current = false;
                throw error;
              }
              show({ text: toastCopy.undone }, UNDONE_MS);
            });
          }}
        >
          {toastCopy.undo}
        </button>
      )}
      <button
        type="button"
        className="toast__close"
        aria-label={toastCopy.dismiss}
        onClick={() => close(leave)}
      >
        <Icon icon={x} size={16} />
      </button>
    </div>
  );
}
