import type { Station } from "@metro/core";
import { useRef } from "react";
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
  /** Sets an end without a toast: each stop of a drag and each slider key. */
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
 * the nearer handle; it follows the pointer (`--pos` through the CSSOM) and snaps to the nearest stop, which sets
 * that end at once; the toast comes once, when the drag ends. Arrows move a handle one stop, Home and End to the
 * termini. Ticks, fill and resting handles are placed by `data-pos`, `data-a` and `data-b` (`scrubber.css`).
 */
export function Scrubber({ stations, from, to, onMove, onSet }: ScrubberProps): ReactElement {
  const fromHandle = useRef<HTMLSpanElement>(null);
  const toHandle = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const count = stations.length;
  const a = from === null ? -1 : stations.indexOf(from);
  const b = to === null ? -1 : stations.indexOf(to);
  const handleOf = (end: ScrubEnd) => (end === "from" ? fromHandle : toHandle);
  const stationOf = (end: ScrubEnd): Station | null => (end === "from" ? from : to);

  /** Places the dragged handle under the pointer and sets its end to the nearest stop. */
  function follow(end: ScrubEnd, fraction: number): void {
    mounted(handleOf(end)).style.setProperty("--pos", `${fraction * 100}%`);
    const station = stationAt(stations, stopAt(fraction, count));
    if (station !== stationOf(end)) onMove(end, station);
  }

  function down(event: PointerEvent<HTMLDivElement>): void {
    // One pointer at a time: a second finger during a drag is ignored.
    if (drag.current !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const fraction = fractionOf(event);
    if (from === null || to === null) {
      // Tap two stops: the first sets From, the second To.
      const end = from === null ? "from" : "to";
      onSet(end, stationAt(stations, stopAt(fraction, count)), null);
      return;
    }
    const end = nearerEnd(fraction * (count - 1), a, b);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.setAttribute("data-dragging", "");
    drag.current = {
      pointerId: event.pointerId,
      end,
      previous: end === "from" ? from : to,
    };
    follow(end, fraction);
  }

  function move(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    follow(current.end, fractionOf(event));
  }

  /** A release keeps the stop and toasts once; a cancelled pointer puts the handle back where it was. */
  function finish(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    clearDrag(event.currentTarget, mounted(handleOf(current.end)));
    const station = stationOf(current.end);
    if (event.type !== "pointerup") onMove(current.end, current.previous);
    else if (station !== null && station !== current.previous)
      onSet(current.end, station, current.previous);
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
  const both = from !== null && to !== null;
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
        {handle("from", from, a)}
        {handle("to", to, b)}
      </div>
      <p className="scrub__ends" aria-hidden="true">
        <span>{stationAt(stations, 0).name}</span>
        <span>{stationAt(stations, count - 1).name}</span>
      </p>
    </div>
  );
}
