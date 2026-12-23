import { assessNearestReliability, findNearestStation, mayReachDhakaArea } from "@metro/core";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { locate } from "./geolocate";
import { isOutside, stations } from "./use-location-outcome";
import type { Outcome } from "./use-location-outcome";

interface Arguments {
  readonly outcome: Outcome;
  /**
   * Counts station picks (the picker, METRO-112). A new pick cancels a Use my location in flight and clears a
   * notice: the pick is the user's latest choice, and a late fix must not replace it, take focus or move the sheet.
   */
  readonly pickSeq: number;
}

export interface LocationFix {
  /** The Use my location button: Try again hands focus to it as the notice that held focus unmounts. */
  readonly locateButton: RefObject<HTMLButtonElement | null>;
  /** The user touched the search box (focus, key or input): a late fix leaves focus and the sheet alone. */
  readonly engage: () => void;
  /** Use my location: asks the device once and shows the result, the rough or out-of-area notice, or the refusal. */
  readonly findMe: () => Promise<void>;
}

/**
 * The device-position half of the slice (METRO-103, METRO-113, planning#336, planning#337): one fix per press,
 * judged by core's reliability and Dhaka-area rules, reported through the outcome. A later action, a station pick
 * or unmounting drops an answer still on its way.
 */
export function useLocationFix({ outcome, pickSeq }: Arguments): LocationFix {
  const locateButton = useRef<HTMLButtonElement>(null);
  /**
   * True once the user touches the search box (focus, key or input) after pressing "Use my location".
   * Not derived from document.activeElement: Safari and macOS Firefox leave focus where it was on a
   * button click, which would read as typing.
   */
  const engagedWithSearch = useRef(false);

  // A pick (`pickSeq`) and unmounting cancel an answer still on its way: it is ignored when it arrives (no
  // callback to the screen, no focus, no sheet move after unmount).
  const [seenPick, setSeenPick] = useState(pickSeq);
  const pickNow = useRef(pickSeq);
  useEffect(() => {
    pickNow.current = pickSeq;
  }, [pickSeq]);
  if (seenPick !== pickSeq) {
    // Derived from the prop during render (no effect needed): the status and any stale notice go at once.
    setSeenPick(pickSeq);
    outcome.clearForPick();
  }

  async function findMe(): Promise<void> {
    const mine = outcome.beginAction();
    const pickAtStart = pickNow.current;
    engagedWithSearch.current = false;
    // Try again unmounts the notice that held focus: keep focus on the stable button.
    if (document.activeElement?.closest(".notice")) locateButton.current?.focus();
    outcome.startLocating();
    const result = await locate();
    // Superseded by a later action, a station pick, or unmounting (which also counts as an action).
    if (!outcome.isLatest(mine) || pickAtStart !== pickNow.current) return;
    const focus = !engagedWithSearch.current;
    if (result.kind !== "position") {
      outcome.showNotice({ kind: result.kind, focus });
      return;
    }
    const { coordinate, accuracyMeters } = result;
    // An invalid position is never "rough": it takes the usual empty state.
    const reliable =
      findNearestStation(stations, coordinate).kind !== "nearest" ||
      assessNearestReliability(stations, coordinate, accuracyMeters).kind === "reliable";
    // A rough fix is outside only when its accuracy circle cannot reach the area (planning#337).
    if (isOutside(coordinate) && (reliable || !mayReachDhakaArea(coordinate, accuracyMeters))) {
      outcome.showOutside(focus, "device");
    } else if (reliable) {
      // A late device fix never pulls focus (or the sheet) out of the search box the user is typing in.
      outcome.show(coordinate, "device", focus);
    } else {
      outcome.showRough(accuracyMeters ?? null, focus);
    }
  }

  return {
    locateButton,
    engage: () => {
      engagedWithSearch.current = true;
    },
    findMe,
  };
}
