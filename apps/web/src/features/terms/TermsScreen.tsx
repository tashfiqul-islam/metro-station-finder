import { datasetProvenance } from "@metro/core";
import type { ReactElement, ReactNode } from "react";

import { Icon } from "../../icons/Icon";
import { check } from "../../icons/shapes/check";
import { chevronLeft } from "../../icons/shapes/chevron-left";
import { chevronRight } from "../../icons/shapes/chevron-right";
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

/** Every section in page order, Privacy first; each one's number is its place here. */
const ALL: readonly TermsSection[] = [...termsCopy.privacy, ...termsCopy.terms];
const numberOf = (id: string): string =>
  String(ALL.findIndex((s) => s.id === id) + 1).padStart(2, "0");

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
  list?.map(({ label, text }) => (
    <Point key={label} label={label}>
      {text}
    </Point>
  ));

/** The body of the sections whose text holds links or dataset dates; the others are their points only. */
function Body({ id, list }: { readonly id: string; readonly list: ReactNode }): ReactNode {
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
          <Point label={termsCopy.stationsLabel}>
            {termsCopy.stationsBefore} <a href={termsLinks.osm}>{termsCopy.stationsOsm}</a>{" "}
            {termsCopy.stationsAfter}
          </Point>
          <Point label={termsCopy.changeLabel}>{termsCopy.change}</Point>
        </ul>
      );
    case "terms-maps":
      return (
        <p>
          {termsCopy.mapsIncludes} {termsCopy.mapsSubjectTo}{" "}
          <a href={termsLinks.googleTerms}>{termsCopy.mapsTerms}</a> {termsCopy.mapsAnd}{" "}
          <a href={termsLinks.googlePrivacy}>{termsCopy.mapsPrivacy}</a>.
        </p>
      );
    case "terms-contact":
      return (
        <p>
          {termsCopy.contactBefore} <a href={termsLinks.issues}>{termsCopy.contactLink}</a>.
        </p>
      );
    default:
      return list === undefined ? null : <ul className="terms__points">{list}</ul>;
  }
}

function Section({ section }: { readonly section: TermsSection }): ReactElement {
  const { id, title, short } = section;
  return (
    <section className="terms__section" aria-labelledby={id}>
      <h2 className="terms__title" id={id}>
        <span className="terms__num" aria-hidden="true">
          {numberOf(id)}
        </span>
        {title}
      </h2>
      {short === undefined ? null : (
        <p className="terms__short">
          <span className="terms__short-label">{termsCopy.shortLabel}</span> {short}
        </p>
      )}
      <Body id={id} list={points(section.points)} />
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
      {list.map((section) => (
        <Section key={section.id} section={section} />
      ))}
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

const tocLinks = ALL.map(({ id, title }) => (
  <li key={id}>
    <a className="terms__toc-link" href={`#${id}`}>
      <span className="terms__num" aria-hidden="true">
        {numberOf(id)}
      </span>
      {title}
    </a>
  </li>
));

/**
 * The Terms and privacy screen (planning#356), a reading page (`layout: "page"`): Back, a title block with the key
 * facts, the jump nav (a collapsed list on a phone, a sticky rail beside the text on a wide screen; CSS shows one),
 * then Privacy (what goes to Google, to our server, what the device keeps) and Terms (what the app is, its data, no
 * warranty, the Google Maps notice of Google Maps Platform Terms §3.2.2(a)(i), changes, contact). Static text with no
 * state and no map overlay, so it prerenders and the offline worker keeps it like every route page (ADR-0037,
 * ADR-0024).
 */
export default function TermsScreen(_props: TermsScreenProps): ReactElement {
  return (
    <div className="terms">
      <nav className="terms__rail" aria-label={termsCopy.tocLabel}>
        <p className="terms__part-label" aria-hidden="true">
          {termsCopy.tocLabel}
        </p>
        <ol className="terms__toc-list">{tocLinks}</ol>
      </nav>
      <div className="terms__doc">
        <Back />
        <header className="terms__head">
          <h1 className="terms__heading">{termsCopy.heading}</h1>
          <p className="terms__dek">{termsCopy.dek}</p>
          <p className="terms__meta">{termsCopy.updated}</p>
          <ul className="terms__facts" aria-label={termsCopy.factsLabel}>
            {termsCopy.facts.map((fact) => (
              <li className="terms__fact" key={fact}>
                <Icon icon={check} size={14} />
                {fact}
              </li>
            ))}
          </ul>
        </header>
        <nav className="terms__toc" aria-label={termsCopy.tocLabel}>
          <details className="terms__toc-box">
            <summary className="terms__toc-summary">
              {termsCopy.tocLabel}
              <Icon icon={chevronRight} size={16} />
            </summary>
            <ol className="terms__toc-list">{tocLinks}</ol>
          </details>
        </nav>
        <Part label={termsCopy.privacyLabel} list={termsCopy.privacy} />
        <Part label={termsCopy.termsLabel} list={termsCopy.terms} />
      </div>
    </div>
  );
}
