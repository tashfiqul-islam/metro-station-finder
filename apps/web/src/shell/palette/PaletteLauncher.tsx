import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";

import { lazyFeature } from "../../lazy-feature";
import type { PaletteTab } from "./CommandPalette";

/** Draws nothing: what the trigger becomes when its chunk cannot be loaded. The shortcut still opens the palette. */
const NoTrigger = (): null => null;

/**
 * The trigger buttons load after first paint, like the offline chip (ADR-0035): their stylesheet uses lazy tokens. A
 * trigger that cannot load fails quietly; it is never a failure region in the header.
 */
const PaletteTrigger = lazyFeature(
  () => import("./PaletteTrigger").catch(() => ({ default: NoTrigger })),
  undefined,
  null,
);

/**
 * The palette itself loads on its first opening, silent while it loads. A chunk that cannot be fetched shows the
 * secondary failure status (`lazy-feature.tsx`): announced, with the Reload button, and focus stays put.
 */
const loadPalette = () => import("./CommandPalette");
const CommandPalette = lazyFeature(loadPalette, undefined, null);
/**
 * Set once the palette's import has failed: `React.lazy` keeps that failure for the page's life, so every later opening
 * shows the failure status at once, and no key is held for a palette that cannot come (planning#335 review).
 */
let paletteFailed = false;
/** The longest wait for the palette to be drawn while keys are held; after it they reach the page again. */
const HOLD_MS = 3000;

/** Apple platforms, where the shortcut reads "⌘K" (`navigator.platform` is "MacIntel" on iPadOS too). */
const APPLE = /Mac|iPhone|iPad|iPod/u;

/** Ctrl+K or Cmd+K, with no other modifier. */
const isPaletteKey = (event: KeyboardEvent): boolean =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  !event.shiftKey &&
  event.key.toLowerCase() === "k";

/** A field that takes typed text keeps its own Ctrl+K. Reads through shadow roots (the Places widget). */
const TEXT_FIELD =
  "input:not([type=button],[type=checkbox],[type=color],[type=file],[type=image],[type=radio],[type=range],[type=reset],[type=submit]),textarea,select";

function inTextField(event: KeyboardEvent): boolean {
  const [target] = event.composedPath();
  return target instanceof HTMLElement && (target.isContentEditable || target.matches(TEXT_FIELD));
}

/**
 * One typed character: a key that prints (one code point), with no shortcut modifier. AltGr (Ctrl and Alt on Windows)
 * types. On Apple platforms Option alone types too (planning#339): Chromium reports it as Alt, never AltGraph, with
 * the composed character as the key (Web-verified, `ModifiersFromEvent` in Chromium's
 * `web_input_event_builders_mac.mm`); Firefox reports AltGraph. Elsewhere Alt without AltGraph is a shortcut.
 */
const printable = (event: KeyboardEvent, apple: boolean): boolean =>
  /^.$/su.test(event.key) &&
  !event.metaKey &&
  (event.getModifierState("AltGraph") || (!event.ctrlKey && (apple || !event.altKey)));

export interface LauncherProps {
  /** The route table's tabs: each action shows its route's tab icon. */
  readonly tabs: readonly PaletteTab[];
  /** The platform string; injected by tests (AC8). */
  readonly platform?: string;
}

/**
 * The command palette's launcher (planning#195): the global Ctrl+K / Cmd+K handler and the open state. A chunk of the
 * palette bucket since planning#307, loaded once the page is hydrated (`AppRoutes`); the trigger and the palette are
 * lazy chunks of their own (planning#195), and the trigger-hiding rules stay in the entry. The
 * shortcut toggles the palette, except in a text field outside it, which keeps its own keys.
 * Focus returns to what opened the palette: the trigger, or what had focus when the shortcut was pressed.
 */
export function PaletteLauncher({
  tabs,
  platform = navigator.platform,
}: LauncherProps): ReactElement {
  /** The element focus returns to, while the palette is open; `undefined` while it is closed. */
  const [opener, setOpener] = useState<HTMLElement | null | undefined>();
  const open = opener !== undefined;
  const apple = APPLE.test(platform);
  /**
   * planning#335: the keys typed from opening until the palette is drawn, which takes a moment on the first opening
   * while its chunk loads; the palette starts with them as its query. A string while waiting; null once focus moves
   * (the palette focuses its input as it is drawn), when it is closed, or when its chunk cannot load (its failure
   * status then needs Enter). Enter is held back while waiting, so it neither runs a row the rider has not seen nor
   * presses what has focus behind; Escape cancels the opening. Keys are held for `HOLD_MS` at most, so a load that
   * never ends does not keep them from the page. shortcut: an IME composition is not buffered; it works once the
   * palette is drawn.
   */
  const typed = useRef<string | null>(null);
  /** When keys stop being held (`Date.now()`), for the opening that set `typed`. */
  const holdUntil = useRef(0);

  function openFrom(focused: HTMLElement | null): void {
    typed.current = paletteFailed ? null : "";
    holdUntil.current = Date.now() + HOLD_MS;
    loadPalette().catch(() => {
      paletteFailed = true;
      typed.current = null;
    });
    setOpener(focused);
  }
  function close(): void {
    typed.current = null;
    setOpener(undefined);
  }
  const typedKeys = (): string => typed.current ?? "";

  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (typed.current !== null && !isPaletteKey(event) && Date.now() < holdUntil.current) {
      if (event.key === "Escape") close();
      else if (printable(event, apple)) typed.current += event.key;
      else if (event.key === "Backspace") typed.current = typed.current.slice(0, -1);
      else if (event.key !== "Enter") return;
      event.preventDefault();
      return;
    }
    // A held key repeats: one press toggles once.
    if (event.repeat || !isPaletteKey(event) || (!open && inTextField(event))) return;
    event.preventDefault();
    const focused = document.activeElement;
    if (open) close();
    else openFrom(focused instanceof HTMLElement ? focused : null);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => onKeyDown(event);
    const moved = (): void => {
      typed.current = null;
    };
    document.addEventListener("keydown", listener);
    document.addEventListener("focusin", moved);
    return () => {
      document.removeEventListener("keydown", listener);
      document.removeEventListener("focusin", moved);
    };
  }, []);

  return (
    <>
      <PaletteTrigger apple={apple} onOpen={openFrom} />
      {open
        ? createPortal(
            <CommandPalette returnTo={opener} onClose={close} tabs={tabs} typed={typedKeys} />,
            document.body,
          )
        : null}
    </>
  );
}
