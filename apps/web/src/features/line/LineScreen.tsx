import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";
import { useId, useState } from "react";
import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { arrowDown } from "../../icons/shapes/arrow-down";
import { arrowUp } from "../../icons/shapes/arrow-up";
import { chevronRight } from "../../icons/shapes/chevron-right";
import { Link } from "../../navigation";
import { stopLabel } from "../station-picker/station-facts";
import { lineCopy } from "./copy";
import { lineStops } from "./stops";
import type { Direction } from "./stops";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/result.css";
import "../../styles/components/line.css";

interface LineScreenProps {
  /** The route takes no query (ADR-0028). */
  readonly params: Readonly<Record<string, never>>;
  /** The line's stations in order: the bundled dataset's, or a test's synthetic line. */
  readonly stations?: readonly Station[];
}

/**
 * The Line screen (planning#192): Line 6's stations in order from the dataset, a direction toggle that reverses the
 * rows (each keeps its own stop number), and a link from each row to its Station detail. The direction is screen
 * state only, never stored. No map overlay: the shell draws the bare line.
 */
export default function LineScreen({
  stations = baselineDataset.stations,
}: LineScreenProps): ReactElement {
  const [direction, setDirection] = useState<Direction>("south");
  const titleId = useId();
  const first = stations[0];
  const last = stations.at(-1);
  // The bundled dataset is validated non-empty; a line with no ends is a defect, so fail visibly.
  if (first === undefined || last === undefined) throw new Error("The line has no stations");
  const choices = [
    { value: "south", icon: arrowDown, terminus: last },
    { value: "north", icon: arrowUp, terminus: first },
  ] as const;
  const towards = direction === "south" ? last : first;
  return (
    <>
      <section className="line-head" aria-labelledby={titleId}>
        <p className="eyebrow">{lineCopy.eyebrow}</p>
        <div className="line-head__row">
          <h1 className="line-head__title" id={titleId}>
            {lineCopy.heading}
          </h1>
          <p className="metric metric--end">
            <span className="metric__unit">{lineCopy.stations(stations.length)}</span>
            <span className="metric__label">{lineCopy.span(first.name, last.name)}</span>
          </p>
        </div>
        <div className="line-head__bar" aria-hidden="true" />
        <div className="line-head__ends" aria-hidden="true">
          <span>{first.name}</span>
          <span>{last.name}</span>
        </div>
      </section>
      <fieldset className="seg line-dir">
        <legend className="visually-hidden">{lineCopy.direction}</legend>
        {choices.map(({ value, icon, terminus }) => (
          <label className="seg__opt" key={value}>
            <input
              className="seg__input"
              type="radio"
              name="line-direction"
              // planning#300: Firefox restores a radio's checked state across a reload, and hydration keeps the DOM's,
              // so a restored choice would show while React draws another. `off` turns that restore off (MDN).
              autoComplete="off"
              value={value}
              checked={direction === value}
              onChange={() => setDirection(value)}
            />
            <Icon icon={icon} size={14} />
            {lineCopy.towards(terminus.name)}
          </label>
        ))}
      </fieldset>
      <ol className="line-list" data-dir={direction} aria-label={lineCopy.list(towards.name)}>
        {lineStops(stations, direction).map(({ station, stop, terminus }) => (
          <li key={station.id}>
            {/* The URL is written here as Route and fare's trip list does: importing `station/href` would split it
                into a lazy chunk of its own. */}
            <Link
              className={terminus ? "line-row line-row--term" : "line-row"}
              href={`/station?station=${station.id}`}
            >
              <span className="line-row__idx" aria-hidden="true">
                {stopLabel(stop)}
              </span>
              <span className="line-row__node" aria-hidden="true">
                <span className="line-row__dot" />
              </span>
              <span className="line-row__text">
                <span className="line-row__name">
                  {station.name}
                  {terminus ? <span className="tag">{lineCopy.terminus}</span> : null}
                </span>
                <span className="line-row__sub">{lineCopy.stop(stop, stations.length)}</span>
              </span>
              <span className="line-row__end" aria-hidden="true">
                <Icon icon={chevronRight} size={16} />
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </>
  );
}
