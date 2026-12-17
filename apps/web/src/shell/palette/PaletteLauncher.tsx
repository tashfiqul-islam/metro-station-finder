import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";

import { lazyFeature } from "../../lazy-feature";
import type { PaletteTab } from "./CommandPalette";

/** Draws nothing: what the trigger becomes when its chunk cannot be loaded. The shortcut still opens the palette. */
const NoTrigger = (): null => null;

/**
 * The trigger buttons load after first paint, like the offline chip (ADR-0029): their stylesheet uses lazy tokens. A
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
const CommandPalette = lazyFeature(() => import("./CommandPalette"), undefined, null);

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

export interface LauncherProps {
  /** The route table's tabs: each action shows its route's tab icon. */
  readonly tabs: readonly PaletteTab[];
  /** The platform string; injected by tests (AC8). */
  readonly platform?: string;
}

/**
 * The command palette's launcher (planning#195): the global Ctrl+K / Cmd+K handler and the open state. A chunk of the
 * palette bucket since planning#307, loaded once the page is hydrated (`AppRoutes`); the trigger and the palette are
 * lazy chunks of their own (ADR-0029 amendment, planning#195), and the trigger-hiding rules stay in the entry. The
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

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      // A held key repeats: one press toggles once.
      if (event.repeat || !isPaletteKey(event) || (!open && inTextField(event))) return;
      event.preventDefault();
      const focused = document.activeElement;
      setOpener(open ? undefined : focused instanceof HTMLElement ? focused : null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <PaletteTrigger apple={APPLE.test(platform)} onOpen={setOpener} />
      {open
        ? createPortal(
            <CommandPalette returnTo={opener} onClose={() => setOpener(undefined)} tabs={tabs} />,
            document.body,
          )
        : null}
    </>
  );
}
