import { datasetProvenance } from "@metro/core";
import type { WalkingPace } from "@metro/core";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";

import { Link } from "../../navigation";
import { setPace, usePace } from "../../preferences/pace";
import { shellCopy } from "../../shell/copy";
import { useToast } from "../../shell/toast";
import {
  appliedPreference,
  applyPreference,
  savePreference,
  subscribePreference,
} from "../../theme/theme";
import type { ThemePreference } from "../../theme/theme";
import { copy } from "../nearest-station/copy";
import { formatIsoDate } from "../nearest-station/format";
import { readRecents, setRecents } from "../place-search/recents";
import { settingsCopy } from "./copy";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/fields.css";
import "../../styles/components/button.css";
import "../../styles/components/button-rest.css";
import "../../styles/components/line.css";
import "../../styles/components/settings.css";

const THEMES: readonly ThemePreference[] = ["system", "light", "dark"];
const PACES: readonly WalkingPace[] = ["normal", "slower"];

/**
 * A theme chosen here applies at once, with no reveal (the circle reveal belongs to the header button), and is
 * saved; the same-page signal in `theme.ts` moves the header button with it.
 */
function chooseTheme(preference: ThemePreference): void {
  applyPreference(preference, document.documentElement);
  savePreference(preference);
}

/**
 * The Settings screen (planning#193): Theme and Walking pace as native radio groups, then the fare source and the
 * About line. Both groups show what this page applies, so the header button, a hidden-then-shown screen and blocked
 * storage all agree.
 */
export default function SettingsScreen(): ReactElement {
  // planning#300: the prerendered page draws System, as the header button does, until React has adopted it.
  const theme = useSyncExternalStore(subscribePreference, appliedPreference, () => "system");
  const pace = usePace();
  const toast = useToast();
  /** Clears the recent stations of search (planning#308); Undo, when there was something to clear, puts them back. */
  function clearRecents(): void {
    const before = readRecents();
    setRecents([]);
    toast.show({
      text: settingsCopy.recentsCleared,
      ...(before.length === 0 ? {} : { undo: () => setRecents(before) }),
    });
  }
  return (
    <>
      <div className="screen-head">
        <p className="eyebrow">{settingsCopy.eyebrow}</p>
        <h1 className="screen-title">{settingsCopy.heading}</h1>
      </div>
      <div className="settings">
        <fieldset className="choice-group">
          <legend className="choice-group__legend">{settingsCopy.theme}</legend>
          <div className="theme-cards">
            {THEMES.map((value) => (
              <label className="theme-card" key={value}>
                <input
                  className="theme-card__input"
                  type="radio"
                  name="theme"
                  // planning#300: Firefox restores a radio's checked state across a reload, and hydration keeps the
                  // DOM's, so a restored choice would hide the saved one. `off` turns that restore off (MDN).
                  autoComplete="off"
                  value={value}
                  checked={theme === value}
                  onChange={() => chooseTheme(value)}
                />
                <span
                  className={`theme-card__preview theme-card__preview--${value}`}
                  aria-hidden="true"
                />
                {/* The handoff's foot and label spans are one here, the same layout, so the label's text stays
                    within the depth the label lint reads. */}
                <span className="theme-card__foot theme-card__label">
                  {shellCopy.themeName[value]}
                  <span className="theme-card__radio" aria-hidden="true" />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="choice-group" aria-describedby="pace-hint">
          <legend className="choice-group__legend">{settingsCopy.pace}</legend>
          <div className="seg">
            {PACES.map((value) => (
              <label className="seg__opt" key={value}>
                <input
                  className="seg__input"
                  type="radio"
                  name="pace"
                  autoComplete="off"
                  value={value}
                  checked={pace === value}
                  onChange={() => setPace(value)}
                />
                {settingsCopy.paceName[value]}
              </label>
            ))}
          </div>
          <p className="field__hint" id="pace-hint">
            {settingsCopy.paceHint}
          </p>
        </fieldset>
        <fieldset className="choice-group" aria-describedby="recents-hint">
          <legend className="choice-group__legend">{settingsCopy.recents}</legend>
          <button type="button" className="btn btn--quiet btn--sm" onClick={clearRecents}>
            {settingsCopy.clearRecents}
          </button>
          <p className="field__hint" id="recents-hint">
            {settingsCopy.recentsHint}
          </p>
        </fieldset>
        <div>
          <p className="footnote">
            {copy.faresAsOf(
              formatIsoDate(datasetProvenance.fares.noticeDate),
              formatIsoDate(datasetProvenance.fares.officialTableRetrieved),
            )}
          </p>
          <p className="footnote">{settingsCopy.about}</p>
        </div>
        {/* planning#356: the Google Maps notice and the privacy facts live on their own page. */}
        <Link className="btn btn--quiet btn--sm settings__terms" href="/terms">
          {settingsCopy.terms}
        </Link>
      </div>
    </>
  );
}
