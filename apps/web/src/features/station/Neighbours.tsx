import type { Station } from "@metro/core";
import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { arrowRight } from "../../icons/shapes/arrow-right";
import { Link } from "../../navigation";
import { stationCopy } from "./copy";
import { stationHref } from "./href";

import "../../styles/fonts-mono.css";
import "../../styles/components/neighbour.css";

/** A neighbouring stop: a link to its own Station detail. */
function Stop({ station }: { readonly station: Station }): ReactElement {
  return (
    <Link className="nb__stop" href={stationHref(station.id)}>
      <span className="nb__dot" aria-hidden="true" />
      <span className="nb__name">{station.name}</span>
    </Link>
  );
}

/** Where the line ends beyond a terminus: a square end mark, no name and no link. */
function LineEnd(): ReactElement {
  return (
    <span className="nb__stop nb__stop--end" aria-hidden="true">
      <span className="nb__dot" />
    </span>
  );
}

/**
 * The position card (handoff `screens/station.*`, `.nb`): the previous stop, this one (`aria-current="location"`)
 * and the next, each neighbour a link to its own detail. At a terminus the line's end takes the missing side. The
 * end labels name the termini the line runs towards, each with an arrow icon pointing its way; at a terminus only
 * the other end is named. The labels repeat the line's ends for the eye only (`aria-hidden`, as in the handoff).
 */
export function Neighbours({
  station,
  stations,
}: {
  readonly station: Station;
  readonly stations: readonly Station[];
}): ReactElement {
  const index = stations.indexOf(station);
  const previous = stations[index - 1];
  const next = stations[index + 1];
  const first = stations[0];
  const last = stations.at(-1);
  return (
    <div className="card">
      <fieldset className="nb" aria-label={stationCopy.position}>
        <div className="nb__track">
          {previous === undefined ? <LineEnd /> : <Stop station={previous} />}
          <span className="nb__stop nb__stop--current" aria-current="location">
            <span className="nb__dot" aria-hidden="true" />
            <span className="nb__name">{station.name}</span>
          </span>
          {next === undefined ? <LineEnd /> : <Stop station={next} />}
        </div>
        <div className="nb__ends" aria-hidden="true">
          {previous === undefined || first === undefined ? (
            <span />
          ) : (
            <span className="nb__end nb__end--start">
              <Icon icon={arrowRight} size={14} />
              {first.name}
            </span>
          )}
          {next === undefined || last === undefined ? (
            <span />
          ) : (
            <span className="nb__end">
              {last.name}
              <Icon icon={arrowRight} size={14} />
            </span>
          )}
        </div>
      </fieldset>
    </div>
  );
}
