import type { Coordinate } from "@metro/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

import type { BaseMap, FrameRoom } from "../../adapters/maps/context";
import { project } from "./projection";
import {
  ARROW,
  FIT,
  KEY_PAN_PX,
  ZOOM_STEP,
  keyView,
  panPx,
  frameView,
  toMap,
  unitsPerPixel,
  wheelPixels,
  zoomBy,
} from "./view";
import type { View } from "./view";

/** Wheel zoom: one 100-pixel notch is about 22 percent. */
const WHEEL_RATE = 0.002;

interface Touch {
  readonly x: number;
  readonly y: number;
}

/** One of the map's own keys over the base map: true when the key was ours. */
function baseKey(base: BaseMap, key: string): boolean {
  const arrow = ARROW[key];
  if (arrow !== undefined) base.panBy(arrow[0] * KEY_PAN_PX, arrow[1] * KEY_PAN_PX);
  else if (key === "+" || key === "=") base.zoomBy(1);
  else if (key === "-" || key === "_") base.zoomBy(-1);
  else if (key === "0") base.fit();
  else return false;
  return true;
}

/**
 * The zoom and pan of the map as state (METRO-111). Every change is applied at once: the view box attribute is
 * set from state with no animation, so reduced motion is honoured by construction. Pointer drag pans, two
 * pointers pinch, the wheel zooms around the pointer, and the keys are the ones in the handoff's interactions
 * (arrows pan 60 px, plus and minus zoom, 0 shows the whole line). Nothing here reads or sends a position.
 *
 * Over the Google base map (planning#197) the same keys and buttons move Google's camera instead, and pointer, wheel
 * and pinch reach Google directly (the overlay takes no pointer events). `onInteract` runs on each interaction with
 * the schematic (a press, the wheel, one of our keys, a button): the first map interaction may load the base map.
 */
export function useMapView(base: BaseMap | null = null, onInteract?: () => void) {
  const [view, setView] = useState<View>(FIT);
  /** The view `frame` last gave the schematic: it holds until the view is another one. */
  const [frameSet, setFrameSet] = useState<View | null>(null);
  /** The latest `onInteract`, read by the wheel listener, which is registered once per base map. */
  const interacted = useRef(onInteract);
  useEffect(() => {
    interacted.current = onInteract;
  });
  const svg = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, Touch>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The last size reported, read outside React: the same size sets no state and renders nothing.
  const seen = useRef({ width: 0, height: 0 });

  // The map's box changes with the sheet (the shell's frame ends where the sheet starts) and the window; the
  // size is what keeps labels and pins at a fixed size on screen.
  // A layout effect, and a first read of the box before the observer reports: WebKit reports a first size a
  // frame later, and until then the labels would be drawn at the wrong size (METRO-115, found in CI on WebKit).
  useLayoutEffect(() => {
    const element = svg.current;
    if (element === null) return () => {};
    const report = (rawWidth: number, rawHeight: number): void => {
      // Whole pixels, and the same size is the same state: a sheet drag reports many sizes, few differ.
      const width = Math.round(rawWidth);
      const height = Math.round(rawHeight);
      if (seen.current.width === width && seen.current.height === height) return;
      seen.current = { width, height };
      setSize({ width, height });
    };
    const first = element.getBoundingClientRect();
    report(first.width, first.height);
    const observer = new ResizeObserver((entries) => {
      for (const { contentRect } of entries) report(contentRect.width, contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = svg.current;
    if (element === null) return () => {};
    const onWheel = (event: WheelEvent): void => {
      // Ctrl or Meta with the wheel is the browser's own page zoom (and a trackpad pinch): leave it alone, so
      // WCAG 1.4.4 Resize Text keeps working over the map.
      // Over the base map the wheel is Google's: it is let through, never zooms the schematic.
      if (base !== null || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      interacted.current?.();
      const rect = element.getBoundingClientRect();
      const pixels = wheelPixels(event.deltaY, event.deltaMode, rect.height);
      setView((current) =>
        zoomBy(
          current,
          Math.exp(-pixels * WHEEL_RATE),
          toMap(current, rect, event.clientX, event.clientY),
        ),
      );
    };
    // Not a React prop: React registers wheel listeners as passive, and a passive listener cannot stop the page.
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [base]);

  function down(event: PointerEvent<SVGSVGElement>): void {
    // Primary button only; Ctrl with a mouse button is a context click on a Mac, not a drag.
    if (event.button !== 0 || (event.pointerType === "mouse" && event.ctrlKey)) return;
    onInteract?.();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone (NotFoundError): no drag starts and nothing is left tracked.
      return;
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function move(event: PointerEvent<SVGSVGElement>): void {
    const before = pointers.current.get(event.pointerId);
    if (before === undefined) return;
    const after = { x: event.clientX, y: event.clientY };
    const rect = event.currentTarget.getBoundingClientRect();
    pointers.current.set(event.pointerId, after);
    if (pointers.current.size === 1) {
      setView((current) => panPx(current, rect, before.x - after.x, before.y - after.y));
      return;
    }
    // Two pointers pinch; a third is ignored. The point under the old midpoint follows the new midpoint.
    const other = [...pointers.current.entries()].find(([id]) => id !== event.pointerId)?.[1];
    if (other === undefined || pointers.current.size > 2) return;
    const oldGap = Math.hypot(before.x - other.x, before.y - other.y);
    const newGap = Math.hypot(after.x - other.x, after.y - other.y);
    const factor = oldGap > 0 ? newGap / oldGap : 1;
    const oldMid = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
    const newMid = { x: (after.x + other.x) / 2, y: (after.y + other.y) / 2 };
    setView((current) =>
      panPx(
        zoomBy(current, factor, toMap(current, rect, oldMid.x, oldMid.y)),
        rect,
        oldMid.x - newMid.x,
        oldMid.y - newMid.y,
      ),
    );
  }

  function release(event: PointerEvent<SVGSVGElement>): void {
    pointers.current.delete(event.pointerId);
  }

  function key(event: KeyboardEvent<SVGSVGElement>): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (base !== null) {
      if (baseKey(base, event.key)) event.preventDefault();
      return;
    }
    const next = keyView(view, event.key, event.currentTarget.getBoundingClientRect());
    if (next === null) return;
    event.preventDefault();
    onInteract?.();
    setView(next);
  }

  return {
    view,
    /** Map units per screen pixel: a size in px times this is the size in the view box. */
    unit: unitsPerPixel(view, size),
    /** The map frame's size in pixels; 0 before layout. */
    width: size.width,
    height: size.height,
    /** The schematic still shows what `frame` last framed. */
    framed: view === frameSet,
    svg,
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: release,
      onPointerCancel: release,
      onLostPointerCapture: release,
      onKeyDown: key,
    },
    zoomIn: () => {
      if (base !== null) return base.zoomBy(1);
      onInteract?.();
      return setView((current) => zoomBy(current, ZOOM_STEP));
    },
    zoomOut: () => {
      if (base !== null) return base.zoomBy(-1);
      onInteract?.();
      return setView((current) => zoomBy(current, 1 / ZOOM_STEP));
    },
    fit: () => {
      if (base !== null) return base.fit();
      onInteract?.();
      return setView(FIT);
    },
    /** Frames these coordinates (a walk and its ends, planning#345) on the base map or the schematic. Not an interaction. */
    frame: (points: readonly Coordinate[], room: FrameRoom) => {
      if (base !== null) return base.frame(points, room);
      const next = frameView(points.map(project));
      setFrameSet(next);
      return setView(next);
    },
    /** Shows the whole line again without counting as an interaction (a framed walk went away). */
    unframe: () => {
      if (base !== null) return base.fit();
      return setView(FIT);
    },
  };
}
