import type { Coordinate, StationId } from "@metro/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement, ReactNode, SVGAttributes } from "react";
import { createPortal, flushSync } from "react-dom";

import type { BaseMap } from "../../adapters/maps/context";
import { Icon } from "../../icons/Icon";
import { maximize } from "../../icons/shapes/maximize";
import { minus } from "../../icons/shapes/minus";
import { plus } from "../../icons/shapes/plus";
import { mapCopy } from "./copy";
import { layoutLabels, routeLabels } from "./labels";
import { lineStops, project, round1 } from "./projection";
import type { LineStop, Point } from "./projection";
import { useMapView } from "./use-map-view";
import { LABELS_ZOOM, viewBoxOf } from "./view";

import "../../styles/components/map.css";

export interface LineMapProps {
  /** Stations drawn as the focus of the screen (nearest, from, to, detail). */
  readonly highlighted?: readonly StationId[];
  /** The user's position, drawn only; never stored or sent anywhere. */
  readonly position?: Coordinate;
  /**
   * The rider's end of the route (a chosen place or the device position, planning#345), its start unless `reversed`:
   * marked, and framed with the station and the route.
   */
  readonly origin?: Coordinate;
  /** The route's path, in the direction it runs. */
  readonly walk?: readonly Coordinate[];
  /** The path is a car route (planning#355): drawn solid instead of dotted. */
  readonly drive?: boolean;
  /** The route's time, drawn as a small label on it (planning#372). */
  readonly time?: string | null;
  /** The route runs from the station to `origin` (planning#371): its start and end marks change places. */
  readonly reversed?: boolean;
  /** A trip between two stations; the stretch between them is drawn over the dimmed line. */
  readonly trip?: { readonly from: StationId; readonly to: StationId };
  /** The Google base map once it has painted (planning#197): the marks are then drawn over it. */
  readonly base?: BaseMap | null;
  /** An interaction with the schematic asks for the base map, if opening the map did not (offline then, planning#353). */
  readonly onInteract?: () => void;
  /** The Google map's element, inside the map's region so Google's own text (logo, terms) is in a landmark. */
  readonly children?: ReactNode;
}

const NONE: readonly StationId[] = [];
const STOPS = lineStops();
const FIRST = STOPS[0];
const LAST = STOPS[STOPS.length - 1];
/** Google zoom from which every station name is drawn: one level past the fit of the whole line. */
const BASE_LABELS_ZOOM = 13;
/**
 * planning#372: the room a framed route leaves on each side: the map controls' column (a 44 px button, its 12 px edge,
 * the half of a mark at the route's end and a gap) on both, so the route stays centred, and a station name above or below an end.
 */
const ROUTE_ROOM = { x: 76, y: 40 } as const;
/** A route end this close to its mark's centre is under the mark and needs no link. */
const LINK_LEAST_PX = 12;
/** How far Google's logo and terms reach into the frame's bottom: their row, less the 8 px the map goes below it. */
const ATTRIBUTION_PX = 20;
/**
 * planning#373: Google's logo and terms are never covered, so over the base map a control is drawn only with the terms' row clear under
 * it: the controls start 2 px into the frame with 4 px of padding round their 44 px buttons (map.css), and the terms are
 * 14 px high at the end of the map, 8 px past the frame's.
 */
const controlsFit = (count: number, height: number): boolean =>
  height === 0 || 2 + 4 + count * 44 + 4 + 14 <= height + 8;
/** The least half-width the labels get (a narrow or not yet measured frame). */
const LEAST_HALF_PX = 96;

/** The marks pane at one Google draw: a coordinate in the pane's pixels (null without a projection), the zoom. */
interface Frame {
  readonly pane: Element | null;
  readonly place: (coordinate: Coordinate) => Point | null;
  readonly zoom: number;
  /** The camera still frames the route: the rider has not moved it. */
  readonly framed: boolean;
}

/**
 * Re-reads the pane, projection and zoom on each Google draw, so the marks follow the camera. A draw is committed at
 * once (`flushSync`), inside Google's own `draw()`, so the marks never lag a zoom or a fit by a frame.
 */
function useFrame(base: BaseMap | null): Frame | null {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    if (base === null) return () => {};
    const read = (): Frame => ({
      pane: base.pane(),
      place: (coordinate) => base.place(coordinate),
      zoom: base.zoom() ?? 0,
      framed: base.framed(),
    });
    const redraw = (): void => setFrame(read());
    redraw();
    return base.subscribe(() => flushSync(redraw));
  }, [base]);
  return base === null ? null : frame;
}

/** The stops placed over the base map, or null while one cannot be placed (the schematic is drawn then). */
function overStops(frame: Frame): readonly LineStop[] | null {
  const placed: LineStop[] = [];
  for (const stop of STOPS) {
    const at = frame.place(stop.coordinate);
    if (at === null) return null;
    placed.push({ ...stop, ...at });
  }
  return placed;
}

const points = (list: readonly Point[]): string =>
  list.map((p) => `${round1(p.x)},${round1(p.y)}`).join(" ");

/** A scale for a transform attribute: three decimals, so the markup stays short. */
const scaleText = (value: number): string => String(Math.round(value * 1000) / 1000);

/** Where a stop's group sits and how it is scaled: fixed-size parts are drawn in pixels inside it. */
const placeAt = (stop: Point, unit: number): string =>
  `translate(${round1(stop.x)} ${round1(stop.y)}) scale(${scaleText(unit)})`;

function nameOf(id: StationId): string {
  return STOPS.find((stop) => stop.id === id)?.name ?? "";
}

/** An end of the route as the directions card marks it: a ring for the start, a heavier accent one for the end. */
function EndMark({
  kind,
  name,
}: {
  readonly kind: "start" | "end";
  readonly name: string;
}): ReactElement {
  return (
    <>
      <circle className="map__end-edge" r="10.5" />
      <circle
        className={`${name} map__end map__end--${kind}`}
        r={kind === "start" ? 6.5 : 6}
        strokeWidth={kind === "start" ? 3.5 : 6}
      />
    </>
  );
}

/**
 * A name with a halo, as two texts: the halo under, the letters over it. One text with `paint-order: stroke` is wrong in
 * WebKit, which paints letter by letter, so each letter's halo covers the end of the letter before it (planning#372).
 */
function HaloText({
  name,
  halo,
  children,
  ...at
}: SVGAttributes<SVGTextElement> & {
  readonly name: string;
  /** The halo's stroke width: half of it shows around the letters. */
  readonly halo: number;
  readonly children: string;
}): ReactElement {
  return (
    <>
      <text {...at} className={`${name}-halo`} strokeWidth={halo} aria-hidden="true">
        {children}
      </text>
      <text {...at} className={name}>
        {children}
      </text>
    </>
  );
}

/** The points a route frames: the rider's end, the highlighted stations and the path; null when there is no walk to frame. */
function walkFocus(
  origin: Coordinate | undefined,
  highlighted: readonly StationId[],
  walk: readonly Coordinate[] | undefined,
): readonly Coordinate[] | null {
  const ends = STOPS.filter((stop) => highlighted.includes(stop.id)).map((stop) => stop.coordinate);
  if (origin === undefined || ends.length === 0) return null;
  return [origin, ...ends, ...(walk ?? [])];
}

function tripStops(stops: readonly LineStop[], trip: LineMapProps["trip"]): readonly LineStop[] {
  if (trip === undefined) return [];
  const a = stops.findIndex((stop) => stop.id === trip.from);
  const b = stops.findIndex((stop) => stop.id === trip.to);
  if (a < 0 || b < 0) return [];
  return stops.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/**
 * The pure SVG schematic of MRT Line 6 (METRO-111): no network, no Google, nothing stored. Layers bottom to
 * top follow the handoff: background, dot grid, line shadow, casing, line, trip highlight, walk path,
 * user pin, station pins, labels. Every value is an attribute or a class; colours come from tokens.
 *
 * The svg is `role="application"` (named by its title, described by its desc) because it is a keyboard
 * stop that pans and zooms (`use-map-view.ts`, `view.ts`); the station list beside it is the text equivalent.
 *
 * Over the Google base map (planning#197, ADR-0030) the marks (no background or dot grid) are drawn in a second,
 * presentation-only svg inside Google's overlay pane, each placed with `base.place` (`fromLatLngToDivPixel`) and
 * placed again on each Google draw; the pane moves with the map during a drag. This svg stays the transparent
 * keyboard stop (`map--overlay`): the keyboard model is unchanged.
 */
export function LineMap({
  highlighted = NONE,
  position,
  origin,
  walk,
  drive = false,
  time = null,
  reversed = false,
  trip,
  base = null,
  onInteract,
  children,
}: LineMapProps): ReactElement {
  if (FIRST === undefined || LAST === undefined) throw new Error("The station dataset is empty");
  const {
    view,
    unit: schematicUnit,
    width,
    height,
    framed: schematicFramed,
    svg,
    handlers,
    zoomIn,
    zoomOut,
    fit,
    frame: frameWalk,
    unframe,
  } = useMapView(base, onInteract);
  // planning#355: a walk makes this the directions view, as in Google Maps: only the route and its two ends are drawn,
  // and the rest of the line and its stations are hidden until the walk goes away.
  const directions = origin !== undefined && highlighted.length > 0;
  // A walk is framed when it appears, when its route answers and when the base map takes over; the whole line is
  // shown again when it goes away (planning#345). The camera moves only then, so a pan or zoom of the user's stays.
  const focus = walkFocus(origin, highlighted, walk);
  const focusKey = focus === null ? null : focus.map((c) => `${c.lat},${c.lng}`).join(" ");
  const framed = useRef(false);
  // The arguments only say when to run: the event reads the current focus itself.
  const reframe = useEffectEvent((_key: string | null, _base: BaseMap | null): void => {
    if (focus !== null) frameWalk(focus, ROUTE_ROOM);
    else if (framed.current) unframe();
    framed.current = focus !== null;
  });
  useEffect(() => reframe(focusKey, base), [focusKey, base]);
  const frame = useFrame(base);
  const over = frame === null || frame.pane === null ? null : overStops(frame);
  const stops = over === null ? STOPS : over;
  const place = (coordinate: Coordinate): Point =>
    (over === null || frame === null ? null : frame.place(coordinate)) ?? project(coordinate);
  const unit = over === null ? schematicUnit : 1;
  // Only while the camera frames the route is its middle the frame's, so only then do the frame's edges limit the labels.
  const held = over === null || frame === null ? schematicFramed : frame.framed;
  const allLabels =
    over === null || frame === null ? view.zoom >= LABELS_ZOOM : frame.zoom >= BASE_LABELS_ZOOM;
  const drawn = directions ? stops.filter((stop) => highlighted.includes(stop.id)) : stops;
  const labels = directions ? null : layoutLabels(drawn, highlighted, allLabels, unit);
  const marked = new Set<StationId>(highlighted);
  const stretch = tripStops(stops, trip);
  const user = position === undefined ? null : place(position);
  // A chosen place is marked as the device position is, but without the pulse: it is not where the user is.
  const start = origin === undefined || position !== undefined ? null : place(origin);
  const path = walk === undefined || walk.length < 2 ? null : walk.map((c) => place(c));
  const px = ({ x, y }: Point): Point => ({ x: x / unit, y: y / unit });
  const [end] = drawn;
  // The route Google gives starts and ends on a street: a faint dotted link joins each of its ends to its own mark.
  const ends =
    path === null || origin === undefined || end === undefined
      ? []
      : reversed
        ? [end, place(origin)]
        : [place(origin), end];
  const links = [path?.[0], path?.at(-1)].flatMap((from, index) => {
    const to = ends[index];
    if (from === undefined || to === undefined) return [];
    return Math.hypot(from.x - to.x, from.y - to.y) > LINK_LEAST_PX * unit ? [[from, to]] : [];
  });
  const route =
    origin === undefined || !directions || end === undefined
      ? null
      : routeLabels({
          station: px(end),
          start: px(place(origin)),
          path: (path ?? []).map(px),
          name: end.name,
          time,
          half: held ? Math.max(LEAST_HALF_PX, width / 2 - ROUTE_ROOM.x) : Number.POSITIVE_INFINITY,
          above: held && height > 0 ? height / 2 : Number.POSITIVE_INFINITY,
          below: held && height > 0 ? height / 2 - ATTRIBUTION_PX : Number.POSITIVE_INFINITY,
        });
  const all = points(stops);
  const head = place(FIRST.coordinate);
  const tail = place(LAST.coordinate);
  const description = mapCopy.describe({
    stations: STOPS.length,
    first: FIRST.name,
    last: LAST.name,
    highlighted: highlighted.map(nameOf).filter((name) => name !== ""),
    position: user !== null,
    place: start !== null,
    walk: path !== null,
    directions,
    drive,
    trip:
      stretch.length > 0 && trip !== undefined
        ? { from: nameOf(trip.from), to: nameOf(trip.to) }
        : null,
  });

  const marks = (
    <>
      <defs>
        <linearGradient
          id="map-line"
          gradientUnits="userSpaceOnUse"
          x1={round1(head.x)}
          y1={round1(head.y)}
          x2={round1(tail.x)}
          y2={round1(tail.y)}
        >
          <stop offset="0" className="map__stop-a" />
          <stop offset="1" className="map__stop-b" />
        </linearGradient>
        <pattern id="map-dots" width="18" height="18" patternUnits="userSpaceOnUse">
          <circle className="map__dot" cx="9" cy="9" r="0.9" />
        </pattern>
      </defs>
      {over === null ? (
        <>
          <rect className="map__bg" x="-3000" y="-3000" width="6710" height="7055" />
          <rect x="-600" y="-600" width="1910" height="2255" fill="url(#map-dots)" />
        </>
      ) : null}
      {directions ? null : (
        <>
          <polyline
            className="map__shadow"
            points={all}
            fill="none"
            strokeWidth="18"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            className="map__casing"
            points={all}
            fill="none"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            className={stretch.length > 0 ? "map__line map__line--dim" : "map__line"}
            points={all}
            fill="none"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {stretch.length > 0 ? (
            <polyline
              className="map__line"
              points={points(stretch)}
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
        </>
      )}
      {links.map((link) => (
        <polyline
          key={points(link)}
          className="map__walk-link"
          points={points(link)}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
        />
      ))}
      {path === null ? null : (
        <>
          {/* planning#372: the casing keeps the route clear of the streets under it, dot by dot on a walk. */}
          <polyline
            className={drive ? "map__walk-casing map__walk-casing--drive" : "map__walk-casing"}
            points={points(path)}
            fill="none"
            strokeWidth={drive ? "10" : "10.5"}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            className={drive ? "map__walk map__walk--drive" : "map__walk"}
            points={points(path)}
            fill="none"
            strokeWidth={drive ? "6" : "7"}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {start === null ? null : (
        <g transform={placeAt(start, unit)}>
          <EndMark kind={reversed ? "end" : "start"} name="map__place" />
        </g>
      )}
      {user === null ? null : (
        <g transform={placeAt(user, unit)}>
          <circle className="map__me-pulse" r="9" />
          <circle className="map__me" r="8" strokeWidth="3" />
        </g>
      )}
      {drawn.map((stop) => (
        <g key={stop.id} transform={placeAt(stop, unit)}>
          {directions ? (
            <EndMark kind={reversed ? "start" : "end"} name="map__pin map__pin--hl" />
          ) : marked.has(stop.id) ? (
            <>
              <circle className="map__pin-halo" r="15" />
              <circle className="map__pin map__pin--hl" r="7.5" strokeWidth="3" />
            </>
          ) : (
            <circle className="map__pin" r="5" strokeWidth="2.5" />
          )}
        </g>
      ))}
      {drawn.map((stop) => {
        const label = labels?.get(stop.id);
        if (label === undefined) return null;
        return (
          <g key={stop.id} transform={placeAt(stop, unit)}>
            {label.kind === "pill" ? (
              <>
                <rect
                  className={marked.has(stop.id) ? "map__pill" : "map__pill map__pill--term"}
                  x={label.x}
                  y={label.y}
                  width={label.width}
                  height={label.height}
                  rx="12"
                />
                <text
                  className="map__pill-text"
                  x={label.textX}
                  y={label.textY}
                  textAnchor="middle"
                  fontSize="12.5"
                >
                  {stop.name}
                </text>
              </>
            ) : (
              <HaloText
                name="map__label"
                halo={3.5}
                x={label.textX}
                y={label.textY}
                textAnchor={label.anchor}
                fontSize="11.5"
              >
                {stop.name}
              </HaloText>
            )}
          </g>
        );
      })}
      {route === null || end === undefined ? null : (
        <g transform={`scale(${scaleText(unit)})`}>
          {route.name === null ? null : (
            <HaloText
              name="map__end-name"
              halo={6}
              x={route.name.x}
              y={route.name.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="13"
            >
              {end.name}
            </HaloText>
          )}
          {route.time === null ? null : (
            <>
              <rect
                className="map__time"
                x={round1(route.time.x - route.time.width / 2)}
                y={round1(route.time.y - route.time.height / 2)}
                width={route.time.width}
                height={route.time.height}
                rx={route.time.height / 2}
                strokeWidth="2"
              />
              <text
                className="map__time-text"
                x={route.time.x}
                y={route.time.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="12.5"
              >
                {time}
              </text>
            </>
          )}
        </g>
      )}
    </>
  );

  return (
    <section
      className={over === null ? "line-map" : "line-map line-map--overlay"}
      aria-label={mapCopy.region}
    >
      {children}
      <svg
        className={over === null ? "map" : "map map--overlay"}
        ref={svg}
        viewBox={viewBoxOf(view)}
        preserveAspectRatio="xMidYMid meet"
        role="application"
        aria-labelledby="map-title"
        aria-describedby="map-desc"
        aria-keyshortcuts={mapCopy.shortcuts}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- custom pan and zoom widget: it takes arrow keys, plus, minus and 0
        tabIndex={0}
        {...handlers}
      >
        <title id="map-title">{mapCopy.title}</title>
        <desc id="map-desc">{description}</desc>
        {over === null ? marks : null}
      </svg>
      {over === null || frame === null || frame.pane === null
        ? null
        : createPortal(
            // The marks inside Google's overlay pane: they move with the map during a drag. The svg above stays the
            // keyboard stop and names the map; this one is presentation only (the station list is the text).
            <svg className="map__marks" aria-hidden="true" focusable="false">
              {marks}
            </svg>,
            frame.pane,
          )}
      <fieldset
        className="map-controls"
        aria-label={mapCopy.controls}
        hidden={over !== null && !controlsFit(2, height)}
      >
        <button
          type="button"
          className="map-controls__btn"
          aria-label={mapCopy.zoomIn}
          onClick={zoomIn}
        >
          <Icon icon={plus} />
        </button>
        <button
          type="button"
          className="map-controls__btn"
          aria-label={mapCopy.zoomOut}
          onClick={zoomOut}
        >
          <Icon icon={minus} />
        </button>
        {over === null || controlsFit(3, height) ? (
          <button
            type="button"
            className="map-controls__btn"
            aria-label={focus === null ? mapCopy.fit : mapCopy.fitRoute}
            // planning#355: in the directions view the button frames the route again, as Google Maps' recentre does.
            onClick={focus === null ? fit : () => frameWalk(focus, ROUTE_ROOM)}
          >
            <Icon icon={maximize} size={18} />
          </button>
        ) : null}
      </fieldset>
      <ol className="line-map__list visually-hidden" aria-label={mapCopy.listLabel}>
        {STOPS.map((stop) => (
          <li key={stop.id}>
            {stop.name}
            {marked.has(stop.id) ? mapCopy.highlightedSuffix : ""}
          </li>
        ))}
      </ol>
    </section>
  );
}
