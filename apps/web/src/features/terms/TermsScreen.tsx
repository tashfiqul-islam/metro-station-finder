import { datasetProvenance } from "@metro/core";
import type { ReactElement, ReactNode } from "react";

import { Icon } from "../../icons/Icon";
import type { IconShapes } from "../../icons/Icon";
import { alert } from "../../icons/shapes/alert";
import { check } from "../../icons/shapes/check";
import { chevronLeft } from "../../icons/shapes/chevron-left";
import { chevronRight } from "../../icons/shapes/chevron-right";
import { externalLink } from "../../icons/shapes/external-link";
import { info } from "../../icons/shapes/info";
import { locateOff } from "../../icons/shapes/locate-off";
import { mapPin } from "../../icons/shapes/map-pin";
import { monitor } from "../../icons/shapes/monitor";
import { refresh } from "../../icons/shapes/refresh";
import { search } from "../../icons/shapes/search";
import { ticket } from "../../icons/shapes/ticket";
import { canGoBackInApp } from "../../navigate";
import { navigate } from "../../navigation";
import { formatIsoDate } from "../nearest-station/format";
import { termsCopy, termsLinks } from "./copy";
import type { TermsPoint, TermsSection } from "./copy";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/terms.css";

interface TermsScreenProps {
  /** The route takes no query (ADR-0028). */
  readonly params: Readonly<Record<string, never>>;
}

/** Each key fact's icon. */
const FACT_ICONS: Readonly<Record<(typeof termsCopy.facts)[number], IconShapes>> = {
  "Free, no accounts": ticket,
  "No cookies of ours": check,
  "Your position never reaches our server": locateOff,
  "Dhaka only": mapPin,
};

/** Each section's icon, by its id; `iconOf` throws for a section added to the copy without one. */
const SECTION_ICONS: Readonly<Record<string, IconShapes>> = {
  "terms-google": search,
  "terms-server": locateOff,
  "terms-device": monitor,
  "terms-about": info,
  "terms-data": ticket,
  "terms-warranty": alert,
  "terms-maps": mapPin,
  "terms-changes": refresh,
  "terms-contact": externalLink,
};
function iconOf(id: string): IconShapes {
  const icon = SECTION_ICONS[id];
  if (icon === undefined) throw new Error(`Terms section ${id} has no icon`);
  return icon;
}

function Point({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <li>
      <strong>{label}</strong> {children}
    </li>
  );
}

const points = (list: readonly TermsPoint[] | undefined): ReactNode =>
  list === undefined ? null : (
    <ul className="terms__points">
      {list.map(({ label, text }) => (
        <Point key={label} label={label}>
          {text}
        </Point>
      ))}
    </ul>
  );

/**
 * What a section shows under its "In short" line without a disclosure: Fares and stations keeps the map data's
 * attribution (OpenStreetMap contributors and Wikidata) and the station notice in view.
 */
function shown(id: string): ReactNode {
  if (id !== "terms-data") return null;
  return (
    <ul className="terms__points">
      <Point label={termsCopy.stationsLabel}>
        {termsCopy.stationsBefore} <a href={termsLinks.osm}>{termsCopy.stationsOsm}</a>{" "}
        {termsCopy.stationsAfter}
      </Point>
      <Point label={termsCopy.changeLabel}>{termsCopy.change}</Point>
    </ul>
  );
}

/**
 * A section's body: the Google Maps notice and Contact always show (the notice is never behind a disclosure); the
 * other bodies are the detail under the "In short" line.
 */
function body(id: string, list: readonly TermsPoint[] | undefined): ReactNode {
  const { fares } = datasetProvenance;
  switch (id) {
    case "terms-data":
      return (
        <ul className="terms__points">
          <Point label={termsCopy.faresLabel}>
            {termsCopy.fares(
              formatIsoDate(fares.noticeDate),
              formatIsoDate(fares.officialTableRetrieved),
            )}
          </Point>
        </ul>
      );
    case "terms-maps":
      return (
        <p className="terms__text">
          {termsCopy.mapsIncludes} {termsCopy.mapsSubjectTo}{" "}
          <a href={termsLinks.googleTerms}>{termsCopy.mapsTerms}</a> {termsCopy.mapsAnd}{" "}
          <a href={termsLinks.googlePrivacy}>{termsCopy.mapsPrivacy}</a>.
        </p>
      );
    case "terms-contact":
      return (
        <p className="terms__text">
          {termsCopy.contactBefore} <a href={termsLinks.issues}>{termsCopy.contactLink}</a>.
        </p>
      );
    default:
      return points(list);
  }
}

/**
 * One section: its icon and h2, the "In short" line, then the detail. With a short line the detail sits in a native
 * disclosure, named for its section, so the panel scans as a list of short lines; without one it shows as is.
 */
function Section({ section }: { readonly section: TermsSection }): ReactElement {
  const { id, title, short } = section;
  const detail = body(id, section.points);
  return (
    <section className="terms__section" aria-labelledby={id}>
      <div className="terms__section-head">
        <span className="terms__chip">
          <Icon icon={iconOf(id)} size={16} />
        </span>
        <h2 className="terms__title" id={id}>
          {title}
        </h2>
      </div>
      {short === undefined ? (
        detail
      ) : (
        <>
          <p className="terms__short">
            <span className="terms__short-label">{termsCopy.shortLabel}</span> {short}
          </p>
          {shown(id)}
          {detail === null ? null : (
            <details className="terms__more">
              <summary className="terms__more-summary">
                {termsCopy.details}
                <span className="visually-hidden">: {title}</span>
                <Icon icon={chevronRight} size={16} />
              </summary>
              <div className="terms__more-body">{detail}</div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Part({
  label,
  list,
}: {
  readonly label: string;
  readonly list: readonly TermsSection[];
}): ReactElement {
  return (
    <div className="terms__part">
      <p className="terms__part-label">{label}</p>
      <div className="terms__group">
        {list.map((section) => (
          <Section key={section.id} section={section} />
        ))}
      </div>
    </div>
  );
}

/**
 * Back to the page the rider came from in the app (history), else Settings, which links here; a modified click keeps
 * the browser's own behaviour. The same rule as Station detail's Back.
 */
function Back(): ReactElement {
  return (
    <a
      className="terms__back"
      href="/settings"
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (canGoBackInApp()) window.history.back();
        else navigate("/settings");
      }}
    >
      <Icon icon={chevronLeft} size={18} />
      {termsCopy.back}
    </a>
  );
}

/**
 * The Terms and privacy screen (planning#356, planning#368), in the panel over our own map like every other screen:
 * Back, a compact header (title, summary, updated date), the key facts as icon rows, then Privacy (what goes to
 * Google, to our server, what the device keeps) and Terms (what the app is, its data, no warranty, the Google Maps
 * notice of Google Maps Platform Terms §3.2.2(a)(i), changes, contact) as grouped sections: each an icon, its title
 * and its "In short" line, with the detail in a disclosure. The Google Maps notice and its two links always show.
 * Static text with no state and no map overlay, so it prerenders and the offline worker keeps it like every route
 * page (ADR-0037, ADR-0024).
 */
export default function TermsScreen(_props: TermsScreenProps): ReactElement {
  return (
    <div className="terms">
      <Back />
      <header className="terms__head">
        <h1 className="terms__heading">{termsCopy.heading}</h1>
        <p className="terms__dek">{termsCopy.dek}</p>
        <p className="terms__meta">{termsCopy.updated}</p>
      </header>
      <ul className="terms__facts" aria-label={termsCopy.factsLabel}>
        {termsCopy.facts.map((fact) => (
          <li className="terms__fact" key={fact}>
            <span className="terms__chip">
              <Icon icon={FACT_ICONS[fact]} size={16} />
            </span>
            {fact}
          </li>
        ))}
      </ul>
      <Part label={termsCopy.privacyLabel} list={termsCopy.privacy} />
      <Part label={termsCopy.termsLabel} list={termsCopy.terms} />
    </div>
  );
}
