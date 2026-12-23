import { useId } from "react";
import type { ReactElement, ReactNode } from "react";

import { termsCopy, termsLinks } from "./copy";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/terms.css";

interface TermsScreenProps {
  /** The route takes no query (ADR-0028). */
  readonly params: Readonly<Record<string, never>>;
}

/** One titled part of the page: an `h2` and the section it names. */
function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  const id = useId();
  return (
    <section className="terms__part" aria-labelledby={id}>
      <h2 className="terms__title" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}

const paragraphs = (lines: readonly string[]): ReactNode =>
  lines.map((line) => <p key={line}>{line}</p>);

/**
 * The Terms and privacy screen (planning#356): what the app does, the Google Maps notice of Google Maps Platform Terms
 * §3.2.2(a)(i), what goes to Google and to our server, what the browser keeps, and where to ask. Static text with no
 * state and no map overlay, so it prerenders and works offline like every route page (ADR-0037, ADR-0024).
 */
export default function TermsScreen(_props: TermsScreenProps): ReactElement {
  return (
    <>
      <div className="screen-head">
        <p className="eyebrow">{termsCopy.eyebrow}</p>
        <h1 className="screen-title">{termsCopy.heading}</h1>
      </div>
      <div className="terms">
        <p>{termsCopy.intro}</p>
        <Part title={termsCopy.googleHeading}>
          <p>
            {termsCopy.googleIncludes} {termsCopy.googleSubjectTo}{" "}
            <a href={termsLinks.googleTerms}>{termsCopy.googleTerms}</a> {termsCopy.googleAnd}{" "}
            <a href={termsLinks.googlePrivacy}>{termsCopy.googlePrivacy}</a>.
          </p>
        </Part>
        <Part title={termsCopy.sentHeading}>{paragraphs(termsCopy.sent)}</Part>
        <Part title={termsCopy.oursHeading}>{paragraphs(termsCopy.ours)}</Part>
        <Part title={termsCopy.deviceHeading}>{paragraphs(termsCopy.device)}</Part>
        <Part title={termsCopy.contactHeading}>
          <p>
            {termsCopy.contactBefore} <a href={termsLinks.issues}>{termsCopy.contactLink}</a>.
          </p>
        </Part>
      </div>
    </>
  );
}
