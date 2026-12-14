import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { search } from "../../icons/shapes/search";
import { paletteCopy } from "./copy";

import "../../styles/components/header-extras.css";
import "../../styles/components/palette-trigger.css";

interface TriggerProps {
  /** An Apple platform: the shortcut reads "⌘K", else "Ctrl K" (handoff, Visual changes rule 3). */
  readonly apple: boolean;
  /** Opens the palette; focus returns to the pressed button. */
  readonly onOpen: (opener: HTMLElement) => void;
}

/**
 * The palette trigger in the controls cluster (handoff revision 10, `header-extras.css`): from 1180 px a wide button
 * with its text and the shortcut, below it a search icon button; one of the two is drawn at any width. Then the
 * divider before the theme button.
 */
export default function PaletteTrigger({ apple, onOpen }: TriggerProps): ReactElement {
  const shared = {
    type: "button",
    "aria-haspopup": "dialog",
    "aria-keyshortcuts": "Control+K Meta+K",
    onClick: (event: { readonly currentTarget: HTMLElement }) => onOpen(event.currentTarget),
  } as const;
  return (
    <>
      <button className="search-trigger" {...shared}>
        <Icon icon={search} size={18} />
        <span className="search-trigger__text">{paletteCopy.name}</span>
        <kbd className="kbd">{apple ? paletteCopy.shortcutApple : paletteCopy.shortcutOther}</kbd>
      </button>
      <button className="icon-btn icon-btn--search" aria-label={paletteCopy.name} {...shared}>
        <Icon icon={search} />
      </button>
      <span className="header-divider" aria-hidden="true" />
    </>
  );
}
