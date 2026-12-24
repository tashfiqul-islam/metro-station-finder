import type { ReactElement } from "react";

import { Icon } from "../icons/Icon";
import { chevronLeft } from "../icons/shapes/chevron-left";
import { canGoBackInApp } from "../navigate";
import { navigate } from "../navigation";

interface BackLinkProps {
  readonly className: string;
  /** Where Back goes when the page was not reached from inside the app, so it never steps out of the app. */
  readonly href: string;
  readonly label: string;
}

/** Back to the previous page in the app, else `href`. A modified click keeps the browser's own behaviour. */
export function BackLink({ className, href, label }: BackLinkProps): ReactElement {
  return (
    <a
      className={className}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (canGoBackInApp()) window.history.back();
        else navigate(href);
      }}
    >
      <Icon icon={chevronLeft} size={18} />
      {label}
    </a>
  );
}
