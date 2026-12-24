import type { Coordinate, Station } from "@metro/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";

import { useMapOverlay } from "../../shell/map/overlay";
import { mounted } from "../../shell/mounted";
import { useSheet } from "../../shell/use-sheet";
import { NearestStation } from "../nearest-station/NearestStation";
import type { LocationOutcome, ShownRoute } from "../nearest-station/NearestStation";
import { PickedStation } from "../station-picker/PickedStation";
import { useShowOnMap } from "../station-picker/show-on-map";
import { topHeight } from "./top-card";

import "../../styles/tokens-parts.css";
import "./nearby-screen.css";

/** No walking route yet (loading or failed): the walk's two ends are still marked and framed. */
const NO_PATH: readonly Coordinate[] = [];

/** Drops the shell's measured card height, and the style attribute with it when nothing else is inline. */
function dropTopHeight(shell: HTMLElement): void {
  shell.style.removeProperty("--top-h");
  if (shell.style.length === 0) shell.removeAttribute("style");
}

/**
 * Marks the shell with `data-top="directions"` while the directions card is drawn, so the map layout's CSS gives the map
 * frame, the header and the full sheet that card's height. On a phone, a card that grows past its CSS height (a notice,
 * larger text) writes its own height to `--top-h`, so no map control sits under it. At the usual size no style attribute
 * is written.
 * shortcut: one shell per page, found by its class; a second shell would need the shell to pass its element.
 */
function useTopCardKind(): void {
  useEffect(() => {
    const shell = mounted({ current: document.querySelector<HTMLElement>(".app") });
    const panel = mounted({ current: document.getElementById("panel") });
    let frame = 0;
    /** Measures the card and writes `--top-h` only when it must change. */
    const fit = (): void => {
      const card = panel.querySelector(".top-card");
      // An open suggestion list covers the map anyway: the card's resting height is what the map frame follows.
      if (card === null || card.querySelector('[aria-expanded="true"]') !== null) {
        if (card === null) dropTopHeight(shell);
        return;
      }
      const want = topHeight(Math.ceil(card.getBoundingClientRect().height), {
        phone: matchMedia("(max-width: 767.98px)").matches,
        mapLayout: shell.dataset["layout"] === "map",
        directions: shell.dataset["top"] === "directions",
        rootPx: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      });
      if (shell.style.getPropertyValue("--top-h") === want) return;
      if (want === "") dropTopHeight(shell);
      else shell.style.setProperty("--top-h", want);
    };
    // No ResizeObserver on the card: WebKit reported a ResizeObserver loop with one, as `--top-h` resizes the map frame.
    // The card changes size only with its content (watched below) or the viewport, so it is measured once per frame
    // after either.
    const later = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const watch = (): void => {
      if (panel.querySelector(".dir-card") === null) delete shell.dataset["top"];
      else shell.dataset["top"] = "directions";
      later();
    };
    const tree = new MutationObserver(watch);
    tree.observe(panel, {
      childList: true,
      subtree: true,
      characterData: true,
      // A Details opening or the suggestion list opening changes the card's height with no node added.
      attributes: true,
      attributeFilter: ["open", "aria-expanded"],
    });
    addEventListener("resize", later);
    watch();
    return () => {
      cancelAnimationFrame(frame);
      tree.disconnect();
      removeEventListener("resize", later);
      delete shell.dataset["top"];
      dropTopHeight(shell);
    };
  }, []);
}

/**
 * The one current result of the screen: a station the user picked by name, or the nearest station to a location. A new
 * one replaces the other; the map highlight, the user pin, focus and the sheet snap all follow this one value.
 */
type Current =
  | { readonly kind: "pick"; readonly station: Station }
  | { readonly kind: "location"; readonly outcome: LocationOutcome };

/**
 * The Nearby screen: the one search field (stations and places), Use my location, then the one current result. The
 * shell's map shows that result as plain data (`useMapOverlay`).
 */
export default function Nearby(): ReactElement {
  const { setSnap, setSheetShown } = useSheet();
  const [current, setCurrent] = useState<Current | null>(null);
  const [picks, setPicks] = useState(0);
  /** How the last station pick was made: a click on an option keeps the field's ring off the result heading. */
  const [source, setSource] = useState<"keyboard" | "pointer">("keyboard");
  const showOnMap = useShowOnMap();
  /** The directions view's station and route, for the map; reset with each new result. */
  const [route, setRoute] = useState<ShownRoute | null>(null);
  /** Whether the slice has sheet content; a picked station is content too. */
  const [ownSheet, setOwnSheet] = useState(false);
  const sheetShown = ownSheet || current?.kind === "pick";
  useEffect(() => {
    setSheetShown(sheetShown);
  }, [setSheetShown, sheetShown]);

  useTopCardKind();

  const origin = current?.kind === "location" ? current.outcome.origin : null;
  // The directions view routes to the station the rider chose, the nearest one until then.
  const highlightedId =
    current?.kind === "pick"
      ? current.station.id
      : origin !== null && route !== null
        ? route.station
        : (current?.outcome.stationId ?? null);
  const position = current?.kind === "location" ? current.outcome.position : null;
  const path = route?.path ?? null;
  const drive = route?.drive ?? false;
  const time = route?.time ?? null;
  const reversed = route?.reversed ?? false;

  useMapOverlay(
    useMemo(
      () => ({
        highlighted: highlightedId === null ? [] : [highlightedId],
        position,
        trip: null,
        walk: origin === null ? null : { origin, path: path ?? NO_PATH, drive, time, reversed },
      }),
      [highlightedId, position, origin, path, drive, time, reversed],
    ),
  );

  const onLocation = useCallback((outcome: LocationOutcome | null): void => {
    // A rough fix or a device fix outside the Dhaka area (null) clears a location result and never a pick: the user
    // asked for nothing new. A place outside the area is an outcome with no station, so it replaces a pick.
    setRoute(null);
    setCurrent((now) => {
      if (outcome !== null) return { kind: "location", outcome };
      return now?.kind === "location" ? null : now;
    });
  }, []);
  // A result, a status or a notice shows in a peeking sheet, so the map keeps most of the screen.
  const settle = useCallback((): void => setSnap("peek"), [setSnap]);
  const pickStation = useCallback(
    (station: Station, how: "keyboard" | "pointer"): void => {
      setSource(how);
      setPicks((count) => count + 1);
      setCurrent({ kind: "pick", station });
      setSnap("peek");
    },
    [setSnap],
  );
  const clear = useCallback((): void => {
    setRoute(null);
    setCurrent(null);
  }, []);

  return (
    <NearestStation
      suppressed={current?.kind === "pick"}
      pickSeq={picks}
      onLocation={onLocation}
      onRoute={setRoute}
      onSheet={setOwnSheet}
      onSettle={settle}
      onPickStation={pickStation}
      onClear={clear}
      after={
        <PickedStation
          station={current?.kind === "pick" ? current.station : null}
          picks={picks}
          source={source}
          onShowOnMap={showOnMap}
        />
      }
    />
  );
}
