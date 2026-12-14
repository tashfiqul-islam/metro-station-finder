import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";

import { Icon } from "../../icons/Icon";
import type { IconShapes } from "../../icons/Icon";
import { arrowDown } from "../../icons/shapes/arrow-down";
import { arrowUp } from "../../icons/shapes/arrow-up";
import { cornerDownLeft } from "../../icons/shapes/corner-down-left";
import { line } from "../../icons/shapes/line";
import { locate } from "../../icons/shapes/locate";
import { mapPin } from "../../icons/shapes/map-pin";
import { moon } from "../../icons/shapes/moon";
import { search } from "../../icons/shapes/search";
import { settings } from "../../icons/shapes/settings";
import { sun } from "../../icons/shapes/sun";
import { ticket } from "../../icons/shapes/ticket";
import { isRoutePath, navigate } from "../../navigation";
import { stopText } from "../../stations/stop";
import { appliedPreference, applyPreference, savePreference } from "../../theme/theme";
import { revealOption } from "../../ui/reveal-option";
import { useSheet } from "../AppShell";
import { mounted } from "../mounted";
import { paletteCopy } from "./copy";
import { paletteResults, stationPath, themeTarget } from "./palette-model";
import type { PaletteAction } from "./palette-model";

import "../../styles/fonts-mono.css";
import "../../styles/components/empty-rest.css";
import "../../styles/components/palette.css";

/** Where each action goes and the icon it shows; the theme action shows the appearance it switches to. */
const PATHS: Record<Exclude<PaletteAction, "theme">, string> = {
  locate: "/",
  fare: "/fare",
  line: "/line",
  settings: "/settings",
};
const ICONS: Record<Exclude<PaletteAction, "theme">, IconShapes> = {
  locate,
  fare: ticket,
  line,
  settings,
};

/** Whether the page shows the dark appearance: a chosen theme, else the system's. */
function showsDark(): boolean {
  const preference = appliedPreference();
  return preference === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : preference === "dark";
}

interface PaletteProps {
  /** Focus goes back here when the palette closes; null when nothing had focus. */
  readonly returnTo: HTMLElement | null;
  readonly onClose: () => void;
  /** The line's stations; the bundled dataset by default. */
  readonly stations?: readonly Station[];
}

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
  stations = baselineDataset.stations,
}: PaletteProps): ReactElement {
  const base = useId();
  const scrim = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { snap, setSnap } = useSheet();
  const [query, setQuery] = useState("");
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
      returnTo?.focus();
    };
  }, [returnTo]);

  useEffect(() => {
    if (activeId !== undefined) revealOption(activeId);
  }, [activeId]);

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
      navigate(PATHS.locate, { focus: ".locate" });
    } else navigate(PATHS[row.action]);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const count = rows.length;
    if (event.key === "Escape") onClose();
    else if (event.key === "Enter") {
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
      action === null ? mapPin : action === "theme" ? (dark ? sun : moon) : ICONS[action];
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
          <Icon icon={icon} size={18} />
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
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="palette__box"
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
          // The input keeps focus: a press on a row or on the scrollbar must not blur it.
          onMouseDown={(event) => event.preventDefault()}
        >
          {results.actions.length === 0 ? null : (
            <fieldset className="palette__set" aria-labelledby={`${base}-actions`}>
              <p className="palette__group" id={`${base}-actions`}>
                {paletteCopy.actionsGroup}
              </p>
              {rows.slice(0, stationStart).map((row, index) => option(row, index))}
            </fieldset>
          )}
          {results.stations.length === 0 ? null : (
            <fieldset className="palette__set" aria-labelledby={`${base}-stations`}>
              <p className="palette__group" id={`${base}-stations`}>
                {paletteCopy.stationsGroup}
              </p>
              {rows.slice(stationStart).map((row, index) => option(row, stationStart + index))}
            </fieldset>
          )}
        </div>
        {/* Always mounted, so "No results" is announced when the text stops matching. */}
        <output className={rows.length === 0 ? "empty" : undefined}>
          {rows.length === 0 ? (
            <>
              <span className="empty__icon" aria-hidden="true">
                <Icon icon={search} size={24} />
              </span>
              <span className="empty__title">{paletteCopy.noResults}</span>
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
