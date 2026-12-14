import type { Station } from "@metro/core";
import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement } from "react";

import { mounted } from "../../shell/mounted";
import { fareCopy } from "./copy";
import { keyStop, nearerEnd, stationAt, stopAt, trackFraction } from "./scrub";
import type { ScrubEnd } from "./scrub";

interface ScrubberProps {
  /** The line in order: one tick per station, the handles' stops index into it. */
  readonly stations: readonly Station[];
  readonly from: Station | null;
  readonly to: Station | null;
  /** Sets an end without a toast: each slider key. */
  readonly onMove: (end: ScrubEnd, station: Station) => void;
  /** Sets an end with the screen's toast, whose Undo restores `previous`: a tap, or once when a drag ends. */
  readonly onSet: (end: ScrubEnd, station: Station, previous: Station | null) => void;
}

interface Drag {
  readonly pointerId: number;
  readonly end: ScrubEnd;
  readonly previous: Station;
}

/** Undoes a drag in the DOM: no `--pos`, no empty style attribute, no `data-dragging`. */
function clearDrag(area: HTMLElement, handle: HTMLElement): void {
  handle.style.removeProperty("--pos");
  // removeProperty leaves an empty style attribute behind; drop it so the page has none at rest.
  if (handle.style.length === 0) handle.removeAttribute("style");
  area.removeAttribute("data-dragging");
}

/** The fraction of the track under a pointer event on it. */
function fractionOf(event: PointerEvent<HTMLElement>): number {
  const box = event.currentTarget.getBoundingClientRect();
  return trackFraction(event.clientX, box.left, box.width);
}

/**
 * The scrubber (handoff `interactions.md`, Route and fare: Scrubber): two `role="slider"` handles on a track of
 * one tick per station. A tap with an end unset sets From, then To. With both set, a pointer on the track captures
 * the nearer handle; it follows the pointer (`--pos` through the CSSOM) and its slider value snaps to the nearest
 * stop. The end is set once, with the toast, when the drag ends: the screen writes its ends to the URL in an
 * effect, and a pointer move is a continuous update whose effects React may flush in the same render as the next
 * move, so a write per stop could bring back a stop already left. Arrows move a handle one stop, Home and End to
 * the termini. Ticks, fill and resting handles are placed by `data-pos`, `data-a` and `data-b` (`scrubber.css`).
 */
export function Scrubber({ stations, from, to, onMove, onSet }: ScrubberProps): ReactElement {
  const fromHandle = useRef<HTMLSpanElement>(null);
  const toHandle = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  // The stop under a dragged handle, shown until the drag ends.
  const [dragged, setDragged] = useState<{
    readonly end: ScrubEnd;
    readonly station: Station;
  } | null>(null);
  const count = stations.length;
  const shownFrom = dragged?.end === "from" ? dragged.station : from;
  const shownTo = dragged?.end === "to" ? dragged.station : to;
  const a = shownFrom === null ? -1 : stations.indexOf(shownFrom);
  const b = shownTo === null ? -1 : stations.indexOf(shownTo);
  const handleOf = (end: ScrubEnd) => (end === "from" ? fromHandle : toHandle);
  const stopOf = (event: PointerEvent<HTMLElement>): Station =>
    stationAt(stations, stopAt(fractionOf(event), count));

  /** Places the dragged handle under the pointer and shows the nearest stop. */
  function follow(end: ScrubEnd, event: PointerEvent<HTMLElement>): void {
    mounted(handleOf(end)).style.setProperty("--pos", `${fractionOf(event) * 100}%`);
    const station = stopOf(event);
    if (station !== (end === "from" ? shownFrom : shownTo)) setDragged({ end, station });
  }

  function down(event: PointerEvent<HTMLDivElement>): void {
    // One pointer at a time: a second finger, during a drag or a tap, is ignored.
    if (drag.current !== null || !event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (from === null || to === null) {
      // Tap two stops: the first sets From, the second To.
      onSet(from === null ? "from" : "to", stopOf(event), null);
      return;
    }
    const end = nearerEnd(fractionOf(event) * (count - 1), a, b);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.setAttribute("data-dragging", "");
    drag.current = {
      pointerId: event.pointerId,
      end,
      previous: end === "from" ? from : to,
    };
    follow(end, event);
  }

  function move(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    follow(current.end, event);
  }

  /**
   * A release sets the end to the stop nearest the release point, with one toast, unless it is where the drag
   * began; a cancelled pointer, or one whose capture is lost before its release, puts the handle back where it was.
   */
  function finish(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    clearDrag(event.currentTarget, mounted(handleOf(current.end)));
    setDragged(null);
    if (event.type !== "pointerup") return;
    const station = stopOf(event);
    if (station !== current.previous) onSet(current.end, station, current.previous);
  }

  function key(end: ScrubEnd, stop: number, event: KeyboardEvent<HTMLSpanElement>): void {
    const next = keyStop(event.key, stop, count);
    if (next === null) return;
    event.preventDefault();
    onMove(end, stationAt(stations, next));
  }

  function handle(end: ScrubEnd, station: Station | null, stop: number): ReactElement | null {
    if (station === null) return null;
    return (
      <span
        ref={handleOf(end)}
        className={`scrub__handle scrub__handle--${end}`}
        data-pos={stop}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a two-thumb range: a native range input has one thumb and cannot carry the station flag
        role="slider"
        tabIndex={0}
        aria-label={end === "from" ? fareCopy.from : fareCopy.to}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={stop + 1}
        aria-valuetext={station.name}
        onKeyDown={(event) => key(end, stop, event)}
      >
        <span className="scrub__flag" aria-hidden="true">
          {station.name}
        </span>
      </span>
    );
  }

  const low = Math.min(a, b);
  const high = Math.max(a, b);
  const both = shownFrom !== null && shownTo !== null;
  return (
    <div className="scrub">
      <p className="scrub__title">{fareCopy.scrubTitle}</p>
      <p className="scrub__hint">{both ? fareCopy.stops(high - low) : fareCopy.scrubHint}</p>
      <div
        className="scrub__area"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      >
        <span className="scrub__track" />
        {both ? <span className="scrub__fill" data-a={low} data-b={high} /> : null}
        {stations.map((station, stop) => (
          <span
            key={station.id}
            className="scrub__tick"
            data-pos={stop}
            data-in={both && stop > low && stop < high ? "" : undefined}
          />
        ))}
        {handle("from", shownFrom, a)}
        {handle("to", shownTo, b)}
      </div>
      <p className="scrub__ends" aria-hidden="true">
        <span>{stationAt(stations, 0).name}</span>
        <span>{stationAt(stations, count - 1).name}</span>
      </p>
    </div>
  );
}
