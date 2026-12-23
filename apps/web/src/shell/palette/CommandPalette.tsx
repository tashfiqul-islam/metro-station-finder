import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactElement, ReactNode } from "react";

import { Icon } from "../../icons/Icon";
import type { IconShapes } from "../../icons/Icon";
import { arrowDown } from "../../icons/shapes/arrow-down";
import { arrowUp } from "../../icons/shapes/arrow-up";
import { cornerDownLeft } from "../../icons/shapes/corner-down-left";
import { mapPin } from "../../icons/shapes/map-pin";
import { moon } from "../../icons/shapes/moon";
import { search } from "../../icons/shapes/search";
import { sun } from "../../icons/shapes/sun";
import { isRoutePath, navigate } from "../../navigation";
import { stopText } from "../../stations/stop";
import { appliedPreference, applyPreference, savePreference } from "../../theme/theme";
import { revealOption } from "../../ui/reveal-option";
import { mounted } from "../mounted";
import { useSheet } from "../use-sheet";
import { paletteCopy } from "./copy";
import { paletteResults, stationPath, themeTarget } from "./palette-model";
import type { PaletteAction } from "./palette-model";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/empty-rest.css";
import "../../styles/components/palette.css";

/** Where each action goes; it shows that route's tab icon. The theme action shows the appearance it switches to. */
const PATHS: Record<Exclude<PaletteAction, "theme">, string> = {
  locate: "/",
  fare: "/fare",
  line: "/line",
  settings: "/settings",
};

/** Whether the page shows the dark appearance: a chosen theme, else the system's. */
function showsDark(): boolean {
  const preference = appliedPreference();
  return preference === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : preference === "dark";
}

/** A route table tab, as `AppRoutes` lists them. */
export interface PaletteTab {
  readonly path: string;
  readonly nav: { readonly icon: IconShapes };
}

interface PaletteProps {
  /** Focus goes back here when the palette closes; null when nothing had focus. */
  readonly returnTo: HTMLElement | null;
  readonly onClose: () => void;
  /**
   * The route table's tabs: an action shows its route's tab icon. Passed in rather than imported, so the palette
   * shares no icon chunk with the route table and the first-visit preload does not carry one (planning#195 review).
   */
  readonly tabs: readonly PaletteTab[];
  /** The line's stations; the bundled dataset by default. */
  readonly stations?: readonly Station[];
  /** The keys typed while the palette's chunk loaded (planning#335): the query it starts with. Read once. */
  readonly typed?: () => string;
}

const NO_KEYS = (): string => "";

type Row =
  | { readonly kind: "action"; readonly action: PaletteAction }
  | { readonly kind: "station"; readonly station: Station };

/**
 * The command palette (planning#195, handoff `interactions.md` "Command palette"): a modal dialog over the whole
 * page, a portal child of `body`. While it is open every other child of `body` is `inert`, so Tab, the pointer and
 * assistive technology reach only the dialog; focus goes to its input. The input is a WAI-ARIA combobox over one
 * listbox in two groups, Actions then Stations, with one active option (`aria-activedescendant`). ArrowDown and
 * ArrowUp move it, wrap and scroll it into view, the pointer moving over a row makes that row active, Enter or a
 * click runs it. Escape, a click on the scrim, the shortcut again or running a row closes it; focus returns to what
 * opened it, and an action that navigates then moves focus as any arrival does.
 */
export default function CommandPalette({
  returnTo,
  onClose,
  tabs,
  stations = baselineDataset.stations,
  typed = NO_KEYS,
}: PaletteProps): ReactElement {
  const base = useId();
  const scrim = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { snap, setSnap } = useSheet();
  const [query, setQuery] = useState(typed);
  const [active, setActive] = useState(0);
  // Read once on opening: the theme does not change while the palette is open.
  const [dark] = useState(showsDark);
  const label = (action: PaletteAction): string =>
    action === "theme" ? paletteCopy.theme(themeTarget(dark)) : paletteCopy.action[action];
  const results = paletteResults({ query, hasRoute: isRoutePath, label, stations });
  const rows: readonly Row[] = [
    ...results.actions.map((action): Row => ({ kind: "action", action })),
    ...results.stations.map(({ station }): Row => ({ kind: "station", station })),
  ];
  const chosen = rows[active];
  const optionId = (row: Row): string =>
    row.kind === "action" ? `${base}-${row.action}` : `${base}-${row.station.id}`;
  const activeId = chosen === undefined ? undefined : optionId(chosen);

  // Before paint: the page behind becomes inert and focus moves in. Undone when the palette closes, before an
  // action's navigation moves focus on.
  useLayoutEffect(() => {
    const dialog = mounted(scrim);
    const behind = [...document.body.children].filter(
      (node) => node !== dialog && !node.hasAttribute("inert"),
    );
    for (const node of behind) node.setAttribute("inert", "");
    mounted(input).focus();
    return () => {
      for (const node of behind) node.removeAttribute("inert");
    };
  }, []);

  // Focus goes back once the palette is gone, after React's commit: React puts focus back on the element that had
  // it before the commit when that element is still there (the page body, after a Tab out of the dialog), which
  // would undo a return made during the commit (planning#195 review). An action's arrival focus runs after this.
  useEffect(
    () => () => {
      returnTo?.focus();
    },
    [returnTo],
  );

  useEffect(() => {
    if (activeId !== undefined) revealOption(activeId);
  }, [activeId]);

  // Escape closes the palette wherever focus is while it is open (the input, the page body after a Tab out of the
  // dialog, or a click that blurred the input); the capture phase sees it first.
  useEffect(() => {
    function onEscape(event: globalThis.KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", onEscape, true);
    return () => document.removeEventListener("keydown", onEscape, true);
  }, [onClose]);

  /** True while the pointer that went down on the scrim is the one that may close it with its click. */
  const downOnScrim = useRef(false);

  function run(row: Row): void {
    onClose();
    if (row.kind === "station") {
      if (snap === "peek") setSnap("half");
      navigate(stationPath(row.station));
    } else if (row.action === "theme") {
      const target = themeTarget(dark);
      applyPreference(target, document.documentElement);
      savePreference(target);
    } else if (row.action === "locate") {
      // Decision 4: Nearby with its button focused; no position is asked for here.
      setSnap("half");
      // planning#355: Use my location at rest; over the directions view, the start field, which opens the search
      // with Use my location beside it. Focus only: the palette never asks for a position.
      navigate(PATHS.locate, { focus: ".ns-locate, button.dir-field" });
    } else navigate(PATHS[row.action]);
  }

  /** A press anywhere in the box but the input brings focus back to it, so the keys keep working. */
  function keepFocus(event: PointerEvent<HTMLElement>): void {
    if (event.target !== input.current) mounted(input).focus();
  }
  /** The input keeps focus: a press on a row, the footer or the scrollbar must not blur it. */
  function holdFocus(event: MouseEvent<HTMLElement>): void {
    if (event.target !== input.current) event.preventDefault();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const count = rows.length;
    if (event.key === "Enter") {
      if (chosen !== undefined) run(chosen);
    } else if (count > 0 && event.key === "ArrowDown") setActive((active + 1) % count);
    else if (count > 0 && event.key === "ArrowUp") setActive((active - 1 + count) % count);
    else return;
    event.preventDefault();
  }

  function option(row: Row, index: number): ReactNode {
    const station = row.kind === "station" ? row.station : null;
    const action = row.kind === "action" ? row.action : null;
    const icon =
      action === null
        ? mapPin
        : action === "theme"
          ? dark
            ? sun
            : moon
          : tabs.find(({ path }) => path === PATHS[action])?.nav.icon;
    return (
      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- ARIA combobox option: focus stays on the input, keys are handled there (aria-activedescendant)
      <div
        key={optionId(row)}
        id={optionId(row)}
        className="palette__item"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native option cannot hold the icon, the hint and the Enter key
        role="option"
        aria-selected={index === active}
        onPointerMove={() => {
          if (index !== active) setActive(index);
        }}
        onClick={() => run(row)}
      >
        <span className="palette__icon" aria-hidden="true">
          {icon === undefined ? null : <Icon icon={icon} size={18} />}
        </span>
        <span className="palette__label">
          {row.kind === "station" ? row.station.name : label(row.action)}
        </span>
        {station === null ? null : (
          <span className="palette__hint">
            {stopText(stations.indexOf(station) + 1, stations.length)}
          </span>
        )}
        <span className="palette__enter" aria-hidden="true">
          <Icon icon={cornerDownLeft} size={14} />
        </span>
      </div>
    );
  }

  const listId = `${base}-list`;
  const stationStart = results.actions.length;
  return (
    // The scrim: a click on it, outside the box, closes the palette.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer-only dismissal; Escape is the keyboard's
    <div
      className="palette"
      ref={scrim}
      // Only a press that starts and ends on the scrim closes it: a text selection dragged out of the box does not.
      onPointerDown={(event) => {
        downOnScrim.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (downOnScrim.current && event.target === event.currentTarget) onClose();
        downOnScrim.current = false;
      }}
    >
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pointer-only focus keeping inside the modal; the keys are on the input */}
      <div
        className="palette__box"
        onPointerDown={keepFocus}
        onMouseDown={holdFocus}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native <dialog> needs its user-agent box reset in palette.css (planning#195, ADR-0034); the page behind is made inert instead
        role="dialog"
        aria-modal="true"
        aria-label={paletteCopy.name}
      >
        <div className="palette__field">
          <Icon icon={search} size={20} />
          <input
            ref={input}
            className="palette__input"
            type="text"
            role="combobox"
            aria-label={paletteCopy.name}
            aria-autocomplete="list"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
            placeholder={paletteCopy.placeholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div
          className="palette__list"
          id={listId}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox popup: a native select cannot hold the icon, the hint and the Enter key
          role="listbox"
          tabIndex={-1}
          aria-label={paletteCopy.results}
          hidden={rows.length === 0}
        >
          {results.actions.length === 0 ? null : (
            <div
              className="palette__set"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic (planning#242)
              role="group"
              aria-labelledby={`${base}-actions`}
            >
              <p className="palette__group" id={`${base}-actions`}>
                {paletteCopy.actionsGroup}
              </p>
              {rows.slice(0, stationStart).map((row, index) => option(row, index))}
            </div>
          )}
          {results.stations.length === 0 ? null : (
            <div
              className="palette__set"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic (planning#242)
              role="group"
              aria-labelledby={`${base}-stations`}
            >
              <p className="palette__group" id={`${base}-stations`}>
                {paletteCopy.stationsGroup}
              </p>
              {rows.slice(stationStart).map((row, index) => option(row, stationStart + index))}
            </div>
          )}
        </div>
        {/* Always mounted, so "No results" is announced when the text stops matching. */}
        <output className={rows.length === 0 ? "empty" : undefined}>
          {rows.length === 0 ? (
            <>
              <span className="empty__icon" aria-hidden="true">
                <Icon icon={search} size={24} />
              </span>
              <span className="empty__title">{paletteCopy.noResults}</span>{" "}
              <span className="empty__text">{paletteCopy.noResultsHint}</span>
            </>
          ) : null}
        </output>
        <div className="palette__foot" aria-hidden="true">
          <span className="palette__keys">
            <kbd className="palette__key">
              <Icon icon={arrowUp} size={12} />
              <Icon icon={arrowDown} size={12} />
            </kbd>
            {paletteCopy.keyNavigate}
          </span>
          <span className="palette__keys">
            <kbd className="palette__key">
              <Icon icon={cornerDownLeft} size={12} />
            </kbd>
            {paletteCopy.keyOpen}
          </span>
          <span className="palette__keys">
            <kbd className="palette__key">{paletteCopy.esc}</kbd>
            {paletteCopy.keyClose}
          </span>
        </div>
      </div>
    </div>
  );
}
