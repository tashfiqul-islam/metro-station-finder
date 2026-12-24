import type { StationId } from "@metro/core";

import { round1 } from "./projection";
import type { LineStop, Point } from "./projection";

/** Which side of its pin a label sits on. */
type Side = "right" | "left" | "below" | "above";

/** A label to draw, in pixels from its stop (the stop's group is scaled to pixels, see `LineMap.tsx`). */
export interface Label {
  readonly kind: "pill" | "halo";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly textX: number;
  readonly textY: number;
  readonly anchor: "start" | "end" | "middle";
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const PILL_HEIGHT = 24;
const HALO_HEIGHT = 14;
/** Space kept between two labels, in pixels. */
const GAP = 2;
/** Order in which the other sides are tried after the stop's own. */
const SIDES: readonly Side[] = ["right", "left", "below", "above"];

/** A pill: width follows the text (7.6px per character plus 9px padding each side), height 24px. */
function pillAt(name: string, side: Side): Label {
  const width = round1(name.length * 7.6 + 18);
  const x = round1(side === "left" ? -14 - width : side === "right" ? 14 : -width / 2);
  const y = side === "below" ? 20 : side === "above" ? -44 : -12;
  return {
    kind: "pill",
    x,
    y,
    width,
    height: PILL_HEIGHT,
    textX: round1(x + width / 2),
    textY: y + 16,
    anchor: "middle",
  };
}

/** A halo label (11.5px text, about 6.4px per character). Every side is reachable on a crowded frame, above included. */
function haloAt(name: string, side: Side): Label {
  const width = round1(name.length * 6.4);
  if (side === "below")
    return {
      kind: "halo",
      x: round1(-width / 2),
      y: 12,
      width,
      height: HALO_HEIGHT,
      textX: 0,
      textY: 22,
      anchor: "middle",
    };
  if (side === "above")
    return {
      kind: "halo",
      x: round1(-width / 2),
      y: -20,
      width,
      height: HALO_HEIGHT,
      textX: 0,
      textY: -10,
      anchor: "middle",
    };
  if (side === "left")
    return {
      kind: "halo",
      x: round1(-11 - width),
      y: -10,
      width,
      height: HALO_HEIGHT,
      textX: -11,
      textY: 4,
      anchor: "end",
    };
  return {
    kind: "halo",
    x: 11,
    y: -10,
    width,
    height: HALO_HEIGHT,
    textX: 11,
    textY: 4,
    anchor: "start",
  };
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right + GAP &&
  b.left < a.right + GAP &&
  a.top < b.bottom + GAP &&
  b.top < a.bottom + GAP;

/**
 * Decides which labels are drawn and on which side, for the map at `unit` map units per screen pixel (METRO-115).
 *
 * Labels have a fixed size in pixels, so at the fit view on a short frame neighbouring stops are only a few
 * pixels apart and their labels would overlap. The rule is deterministic: labels are placed in priority order,
 * marked stations (nearest, selected, in the order given) before the two termini before every other station
 * (the last only when `all` is set, from `LABELS_ZOOM`). Each takes the first side from its own, then right, left,
 * below, above, that overlaps no label already placed; one that fits on no side is not drawn (its pin and its
 * place in the station list remain).
 */
export function layoutLabels(
  stops: readonly LineStop[],
  marked: readonly StationId[],
  all: boolean,
  unit: number,
): ReadonlyMap<StationId, Label> {
  const first = [...new Set(marked)].flatMap((id) => stops.filter((stop) => stop.id === id));
  const rest = stops.filter((stop) => !marked.includes(stop.id));
  const order = [
    ...first,
    ...rest.filter((stop) => stop.terminus),
    ...(all ? rest.filter((stop) => !stop.terminus) : []),
  ];
  const placed = new Map<StationId, Label>();
  const boxes: Box[] = [];
  for (const stop of order) {
    const pill = marked.includes(stop.id) || stop.terminus;
    const sides = [stop.placement, ...SIDES.filter((side) => side !== stop.placement)];
    for (const side of sides) {
      const label = pill ? pillAt(stop.name, side) : haloAt(stop.name, side);
      const left = stop.x / unit + label.x;
      const top = stop.y / unit + label.y;
      const box = { left, top, right: left + label.width, bottom: top + label.height };
      if (boxes.some((other) => overlaps(box, other))) continue;
      boxes.push(box);
      placed.set(stop.id, label);
      break;
    }
  }
  return placed;
}

/** The station's name in the directions view: 13px text, about 7.4px a character, centred at (x, y). */
const NAME_HEIGHT = 16;
/** From the pin's centre to the middle of its name, clear of the mark. */
const NAME_OFFSET = 30;
const TIME_HEIGHT = 22;
/** Half the square kept clear around each end's mark. */
const MARK_REACH = 13;
/** How far apart the route is sampled. */
const STEP = 4;
/** Where the time may sit beside the route, the middle first. */
const ALONG = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];
/** More than any route has samples: a side of the station no name may take while the other is free. */
const TAKEN = 1e6;
/** The most of the route, in samples, a name may cover: the route going straight through it, a slope included. */
const THROUGH = 6;
/** Clear space between the route's middle line and the time beside it. */
const TIME_GAP = 9;

export interface RouteLabels {
  /** The middle of the station's name; null with no clear place for it. */
  readonly name: Point | null;
  /** The time's box around its middle, beside the route; null with no time or no clear place for it. */
  readonly time: (Point & { readonly width: number; readonly height: number }) | null;
}

const boxAt = ({ x, y }: Point, width: number, height: number): Box => ({
  left: x - width / 2,
  top: y - height / 2,
  right: x + width / 2,
  bottom: y + height / 2,
});

/** Points every few pixels along the path, its own corners included. */
function sample(path: readonly Point[]): readonly Point[] {
  return path.flatMap((to, index) => {
    const from = path[index - 1];
    if (from === undefined) return [to];
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / STEP));
    return Array.from({ length: steps }, (_, step) => ({
      x: from.x + ((to.x - from.x) * (step + 1)) / steps,
      y: from.y + ((to.y - from.y) * (step + 1)) / steps,
    }));
  });
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/**
 * The two labels of the directions view (planning#372), in pixels. While the camera frames the route, the route is
 * centred in the frame, so a label kept within `half` a clear width of the route's centre never runs under the map
 * controls or off the edge; once the rider moves the camera the caller gives no limits (infinite ones). The
 * name goes above or below its station, on the side the route crosses least (the outer side when equal), and shifts
 * along but always stays over its mark; it leaves a side where the start's mark, the top card or Google's logo and terms
 * are. The time sits beside the route, as near its middle as it is clear of the route, the marks and the name. A label
 * with no place free is not drawn, as the sheet says it too.
 */
export function routeLabels({
  station,
  start,
  path,
  name,
  time,
  half,
  above,
  below,
}: {
  readonly station: Point;
  readonly start: Point;
  readonly path: readonly Point[];
  readonly name: string;
  readonly time: string | null;
  /** Half the width free for labels. */
  readonly half: number;
  /** How far over the route's middle labels may reach: the top card is above. */
  readonly above: number;
  /** How far under the route's middle labels may reach: Google's logo and terms are below. */
  readonly below: number;
}): RouteLabels {
  const all = [station, start, ...path];
  const middle = (axis: "x" | "y"): number => {
    const values = all.map((point) => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  const centre = middle("x");
  const along = sample(path);
  const width = name.length * 7.4;
  const free = Math.max(0, half - width / 2);
  const x = clamp(
    clamp(station.x, centre - free, centre + free),
    station.x - width / 2 + MARK_REACH,
    station.x + width / 2 - MARK_REACH,
  );
  const outer = station.y <= middle("y") ? -NAME_OFFSET : NAME_OFFSET;
  const crossed = (box: Box): number =>
    along.filter((p) => p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom)
      .length;
  const nameAt = (offset: number): Box => boxAt({ x, y: station.y + offset }, width, NAME_HEIGHT);
  const startBox = boxAt(start, 2 * MARK_REACH, 2 * MARK_REACH);
  const ceiling = middle("y") - above;
  const floor = middle("y") + below;
  const cost = (offset: number): number => {
    const box = nameAt(offset);
    const taken = overlaps(box, startBox) || box.top < ceiling || box.bottom > floor;
    return crossed(box) + (taken ? TAKEN : 0);
  };
  const side = cost(-outer) < cost(outer) ? -outer : outer;
  const placed = cost(side) <= THROUGH ? { x: round1(x), y: round1(station.y + side) } : null;
  if (time === null || along.length === 0) return { name: placed, time: null };

  const size = { width: round1(time.length * 6.8 + 18), height: TIME_HEIGHT };
  const taken = [
    ...(placed === null ? [] : [boxAt(placed, width, NAME_HEIGHT)]),
    boxAt(station, 2 * MARK_REACH, 2 * MARK_REACH),
    startBox,
  ];
  const across = size.width / 2 + TIME_GAP;
  const down = size.height / 2 + TIME_GAP;
  const beside = ALONG.flatMap((share) => {
    const on = along[Math.floor(share * (along.length - 1))] ?? station;
    return [
      { x: on.x + across, y: on.y },
      { x: on.x - across, y: on.y },
      { x: on.x, y: on.y - down },
      { x: on.x, y: on.y + down },
    ];
  }).filter(
    (at) =>
      Math.abs(at.x - centre) + size.width / 2 <= half &&
      at.y - size.height / 2 >= ceiling &&
      at.y + size.height / 2 <= floor &&
      !taken.some((other) => overlaps(boxAt(at, size.width, size.height), other)),
  );
  // The least of the route under it: none, unless the route winds round every place.
  const over = (point: Point): number =>
    crossed(boxAt(point, size.width + TIME_GAP, size.height + TIME_GAP));
  const places = beside.map((point) => ({
    point,
    over: over(point),
  }));
  const least = Math.min(...places.map((place) => place.over));
  const at = places.find((place) => place.over === least)?.point;
  return {
    name: placed,
    time: at === undefined ? null : { x: round1(at.x), y: round1(at.y), ...size },
  };
}
