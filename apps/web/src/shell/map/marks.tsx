import type { ReactElement, SVGAttributes } from "react";

import { round1 } from "./projection";
import type { Point } from "./projection";

export const points = (list: readonly Point[]): string =>
  list.map((p) => `${round1(p.x)},${round1(p.y)}`).join(" ");

/** A scale for a transform attribute: three decimals, so the markup stays short. */
export const scaleText = (value: number): string => String(Math.round(value * 1000) / 1000);

/** Where a stop's group sits and how it is scaled: fixed-size parts are drawn in pixels inside it. */
export const placeAt = (stop: Point, unit: number): string =>
  `translate(${round1(stop.x)} ${round1(stop.y)}) scale(${scaleText(unit)})`;

/** An end of the route as the directions card marks it: a ring for the start, a heavier accent one for the end. */
export function EndMark({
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
 * A name with a halo, as two texts: the halo under, the letters over it. With `paint-order: stroke` WebKit paints
 * letter by letter, so each letter's halo covers the end of the letter before it.
 */
export function HaloText({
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
