import { baselineDataset } from "@metro/core";
import type { Station, StationDataset, StationId } from "@metro/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";

import { Icon } from "../../icons/Icon";
import { alert } from "../../icons/shapes/alert";
import { info } from "../../icons/shapes/info";
import { swap } from "../../icons/shapes/swap";
import { navigate, useNavigations } from "../../navigation";
import { shellCopy } from "../../shell/copy";
import { useMapOverlay } from "../../shell/map/overlay";
import { mounted } from "../../shell/mounted";
import { useSheet } from "../../shell/use-sheet";
import { useToast } from "../../shell/use-toast";
import { fareHref } from "../station/href";
import { fareCopy } from "./copy";
import { fareCell } from "./fare-bands";
import { FareMap } from "./FareMap";
import { Scrubber } from "./Scrubber";
import { StationPicker } from "./StationPicker";
import { StationsOnTrip } from "./StationsOnTrip";
import { Ticket } from "./Ticket";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/button.css";
import "../../styles/components/button-rest.css";
import "../../styles/components/roundel.css";
import "../../styles/components/route.css";
import "../../styles/components/fields.css";
import "../../styles/components/search.css";
import "../../styles/components/notice.css";
import "../../styles/components/ticket.css";
import "../../styles/components/ticket-trip.css";
import "../../styles/components/along.css";
import "../../styles/components/scrubber.css";
import "../../styles/components/fare-map.css";

const PATH = "/fare";
/** The route's own path or a pair's page under it (planning#306), a trailing slash allowed. */
const FARE_ENTRY = /^\/fare(?:\/[^/]+\/[^/]+)?\/?$/u;
/** The route's own path, where an old query link lands; a pair's page is not one. */
const OLD_LINK = /^\/fare\/?$/u;

type End = "from" | "to";

interface Ends {
  readonly from: StationId | null;
  readonly to: StationId | null;
}

/** An end the URL named: a station id, or "unknown" for an id the line lacks (planning#303). */
type EndParam = StationId | "unknown";

/**
 * The ends a link named with an id the line lacks: "unknown", or an id `stations` does not hold (a dataset other than
 * the one the URL is checked against, planning#304).
 */
const unknownEnds = (
  from: EndParam | null,
  to: EndParam | null,
  stations: readonly Station[],
): readonly End[] =>
  (["from", "to"] as const).filter((end) => {
    const param = end === "from" ? from : to;
    return param !== null && !stations.some(({ id }) => id === param);
  });

/** An end param as a station id: "unknown" sets no station. */
const known = (value: EndParam | null): StationId | null => (value === "unknown" ? null : value);

/** Sets the document title. Outside the component: the React Compiler refuses this write inside FareScreen. */
function nameDocument(title: string): void {
  document.title = shellCopy.documentTitle(title);
}

interface FareScreenProps {
  /** The route's typed query: station ids only (ADR-0028), or "unknown" for an id the line lacks. */
  readonly params: { readonly from?: EndParam; readonly to?: EndParam };
  /** The stations and the fare table: the bundled dataset, or a test's table with a gap (planning#190 AC7). */
  readonly dataset?: StationDataset;
}

/**
 * The URL of a pair of ends: only station ids ever reach it (ADR-0009). Two different stations: the pair's own
 * prerendered page, `/fare/<from>/<to>` (planning#306); else the route with its query.
 */
function urlOf({ from, to }: Ends): string {
  if (from !== null && to !== null) return fareHref({ from, to });
  const query = new URLSearchParams();
  if (from !== null) query.set("from", from);
  if (to !== null) query.set("to", to);
  const text = query.toString();
  return text === "" ? PATH : `${PATH}?${text}`;
}

function EndButton({
  end,
  station,
  buttonRef,
  onPress,
}: {
  readonly end: End;
  readonly station: Station | null;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onPress: () => void;
}) {
  const label = end === "from" ? fareCopy.from : fareCopy.to;
  const value = station?.name ?? fareCopy.choose;
  return (
    <button
      ref={buttonRef}
      className="route__end"
      type="button"
      aria-haspopup="listbox"
      aria-label={fareCopy.end(label, value)}
      onClick={onPress}
    >
      <span className={`route__dot route__dot--${end}`} aria-hidden="true" />
      <span className="route__text">
        <span className="route__label">{label}</span>{" "}
        <span className={station === null ? "route__value route__value--empty" : "route__value"}>
          {value}
        </span>
      </span>
    </button>
  );
}

/**
 * Route and fare (planning#190): pick a From and a To station and read the single-journey fare ticket and the
 * stations on the trip; the shell's map highlights the trip. The state is two station ids. A station id in the URL
 * sets that end and leaves the other as it is (Station detail sends `?from=` alone); the screen writes its two ids
 * back to the URL in place. No Google call and no `/api` call: the fare comes from core `findFare`.
 */
export default function FareScreen({
  params,
  dataset = baselineDataset,
}: FareScreenProps): ReactElement {
  const { stations, fares } = dataset;
  const { setSnap } = useSheet();
  const toast = useToast();
  const fromButton = useRef<HTMLButtonElement>(null);
  const toButton = useRef<HTMLButtonElement>(null);
  const paramFrom = params.from ?? null;
  const paramTo = params.to ?? null;
  const [ends, setEnds] = useState<Ends>({ from: known(paramFrom), to: known(paramTo) });
  /** The ends the last link named with an id the line lacks; each shows a notice until that end is set. */
  const [unknown, setUnknown] = useState(() => unknownEnds(paramFrom, paramTo, stations));
  /** The pair the screen itself last wrote to the URL; it starts as the pair the URL brought. */
  const written = useRef<Ends>({ from: known(paramFrom), to: known(paramTo) });
  const [picking, setPicking] = useState<End | null>(null);
  const [flipped, setFlipped] = useState(false);

  const station = (id: StationId | null): Station | null =>
    stations.find((each) => each.id === id) ?? null;
  const from = station(ends.from);
  const to = station(ends.to);
  const fromId = from?.id ?? null;
  const toId = to?.id ?? null;

  // An id the URL brings sets its end. Declared before the URL write below, so in the render that brings it the old
  // pair is never written over it. The echo of the screen's own last write is not news: it can arrive after a newer
  // pair is already set (a continuous-priority update shares a render with the flushed write), and must not bring
  // the old pair back.
  // An "unknown" end is never an echo (the screen writes only ids), so it clears that end and shows its notice.
  useEffect(() => {
    if (paramFrom === written.current.from && paramTo === written.current.to) return;
    const pick = (param: EndParam | null, now: StationId | null) =>
      param === null ? now : known(param);
    setEnds((now) => ({ from: pick(paramFrom, now.from), to: pick(paramTo, now.to) }));
    setUnknown(unknownEnds(paramFrom, paramTo, stations));
  }, [paramFrom, paramTo, stations]);

  useEffect(() => {
    const pair = { from: fromId, to: toId };
    written.current = pair;
    const url = urlOf(pair);
    const { pathname, search } = window.location;
    // Only over this route's own entry, its pair pages included: a Back can land on another route before this effect
    // runs (planning#279). An old query link with both ends becomes the pair's page here, with no new history entry.
    if (!FARE_ENTRY.test(pathname)) return;
    if (pathname + search !== url) navigate(url, { replace: true });
  }, [fromId, toId]);
  // planning#311: a Back or Forward to an old query link of the pair already shown keeps the same ids, so the write
  // above does not run; this one does, on each navigation, as Station detail does (planning#304). Only over the bare
  // route path, and only when every end the link names is the one shown: a link naming a new end is the write's, once
  // that end is set. The pair's page it writes is not the bare path, so it cannot run again.
  const navigations = useNavigations();
  /** Replaces an old link of the shown ends with their URL; `_navigation` only names the navigation that runs it. */
  const toPage = useEffectEvent((_navigation: number): void => {
    const { pathname, search } = window.location;
    const shown = (param: EndParam | null, id: StationId | null) => param === null || param === id;
    if (!OLD_LINK.test(pathname) || !shown(paramFrom, fromId) || !shown(paramTo, toId)) return;
    const url = urlOf({ from: fromId, to: toId });
    if (pathname + search !== url) navigate(url, { replace: true });
  });
  useEffect(() => toPage(navigations), [navigations]);

  // planning#348 m4: a pair's page names the pair, as its prerendered title does. `AppRoutes` sets the route's title
  // in a layout effect, which runs before this one (as on Station detail).
  const title =
    from !== null && to !== null && from !== to
      ? fareCopy.pairTitle(from.name, to.name)
      : fareCopy.title;
  useEffect(() => nameDocument(title), [title]);

  // `useMapOverlay` sends only an overlay that draws something new, so a fresh object per render costs nothing.
  useMapOverlay({
    highlighted: [...new Set([fromId, toId].filter((id) => id !== null))],
    position: null,
    trip: fromId !== null && toId !== null ? { from: fromId, to: toId } : null,
    walk: null,
  });

  const buttonOf = (end: End) => (end === "from" ? fromButton : toButton);
  function open(end: End): void {
    setPicking(end);
    setSnap("full");
  }
  /** Closes the picker and returns focus to the end button that opened it. */
  function close(end: End): void {
    setPicking(null);
    mounted(buttonOf(end)).focus();
  }
  /** An end set in the screen is settled: its unknown-end notice never comes back, even when an Undo clears it. */
  function settle(settled: readonly End[]): void {
    setUnknown((now) => now.filter((end) => !settled.includes(end)));
  }
  /** Sets one end, as the pickers, the scrubber and the fare map all do: one state, so all three agree. */
  function move(end: End, chosen: Station): void {
    setEnds((now) => ({ ...now, [end]: chosen.id }));
    settle([end]);
  }
  /**
   * Sets the ends in `next` with the toast that names `end` set to `chosen`; its Undo puts back the ends in
   * `restore` and leaves the other as it is now.
   */
  function set(end: End, chosen: Station, restore: Partial<Ends>, next: Partial<Ends>): void {
    setEnds((now) => ({ ...now, ...next }));
    settle((["from", "to"] as const).filter((key) => key in next));
    toast.show({
      text: end === "from" ? fareCopy.originSet(chosen.name) : fareCopy.destinationSet(chosen.name),
      undo: () => setEnds((now) => ({ ...now, ...restore })),
    });
  }
  /** A trip chosen on the fare map: the toast names the To end, or From when only From changed. */
  function chooseTrip(a: Station, b: Station): void {
    const [end, chosen] = ends.to === b.id ? (["from", a] as const) : (["to", b] as const);
    set(end, chosen, { from: ends.from, to: ends.to }, { from: a.id, to: b.id });
  }
  function choose(end: End, chosen: Station): void {
    close(end);
    // Back to half, as the handoff's route-toast draws it: the toast sits above the sheet's snap and would be
    // off screen above a full sheet.
    setSnap("half");
    set(end, chosen, { [end]: ends[end] }, { [end]: chosen.id });
  }

  let result: ReactElement | null = null;
  if (from !== null && to !== null && from === to) {
    result = (
      <div className="notice" data-tone="warn" role="alert">
        <span className="notice__chip" aria-hidden="true">
          <Icon icon={alert} size={18} />
        </span>
        <div className="notice__body">
          <p className="notice__text">{fareCopy.same}</p>
          <div className="notice__actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => open("to")}>
              {fareCopy.chooseDestination}
            </button>
          </div>
        </div>
      </div>
    );
  } else if (from !== null && to !== null) {
    const a = stations.indexOf(from);
    const b = stations.indexOf(to);
    // In travel order. The line runs north to south, so a northbound trip is the slice read backwards (ES2022 has
    // no `toReversed`).
    const trip =
      a < b
        ? stations.slice(a, b + 1)
        : stations.slice(b, a + 1).reduceRight<Station[]>((list, each) => list.concat(each), []);
    const cell = fareCell(fares, from.id, to.id);
    result = (
      <>
        {/* A fare is never zero: a zero or a gap reads as no fare (`fareCell`). */}
        {cell.kind === "fare" ? (
          <Ticket stations={stations} from={from} to={to} amount={cell.amount} />
        ) : (
          <output className="notice" data-tone="info">
            <span className="notice__chip" aria-hidden="true">
              <Icon icon={info} size={18} />
            </span>
            <span className="notice__body">
              <span className="notice__text">{fareCopy.noFare}</span>
            </span>
          </output>
        )}
        <StationsOnTrip key={`${from.id}-${to.id}`} trip={trip} />
      </>
    );
  }

  return (
    <>
      <div className="screen-head">
        <p className="eyebrow">{fareCopy.eyebrow}</p>
        <h1 className="screen-title">{fareCopy.title}</h1>
      </div>
      <div className="route">
        <div className="route__ends">
          <span className="route__rail" aria-hidden="true" />
          <EndButton
            end="from"
            station={from}
            buttonRef={fromButton}
            onPress={() => open("from")}
          />
          <span className="route__divider" aria-hidden="true" />
          <EndButton end="to" station={to} buttonRef={toButton} onPress={() => open("to")} />
          <button
            className="route__swap"
            type="button"
            aria-label={fareCopy.swap}
            disabled={from === null || to === null}
            data-flipped={flipped ? "" : undefined}
            onClick={() => {
              setEnds((now) => ({ from: now.to, to: now.from }));
              setFlipped((now) => !now);
            }}
          >
            <Icon icon={swap} size={20} />
          </button>
        </div>
        <Scrubber
          stations={stations}
          from={from}
          to={to}
          onMove={move}
          onSet={(end, chosen, previous) =>
            set(end, chosen, { [end]: previous?.id ?? null }, { [end]: chosen.id })
          }
        />
      </div>
      {picking === null
        ? unknown
            .filter((end) => (end === "from" ? from : to) === null)
            .map((end) => (
              <output key={end} className="notice" data-tone="warn">
                <span className="notice__chip" aria-hidden="true">
                  <Icon icon={alert} size={18} />
                </span>
                <span className="notice__body">
                  <span className="notice__text">
                    {fareCopy.unknownEnd(end === "from" ? fareCopy.from : fareCopy.to)}
                  </span>
                </span>
              </output>
            ))
        : null}
      {picking === null ? (
        result
      ) : (
        <StationPicker
          key={picking}
          label={picking === "from" ? fareCopy.from : fareCopy.to}
          stations={stations}
          onChoose={(chosen) => choose(picking, chosen)}
          onClose={() => close(picking)}
        />
      )}
      {picking === null ? (
        <FareMap stations={stations} fares={fares} from={from} to={to} onChoose={chooseTrip} />
      ) : null}
    </>
  );
}
