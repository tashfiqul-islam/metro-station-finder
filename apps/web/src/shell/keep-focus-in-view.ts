/**
 * planning#301 (WCAG 2.4.11): focus moved into the sheet's content while the sheet was taller (a result focuses its
 * heading as the sheet settles from full to half) can end up below the shrunk sheet, under the tab bar. When the
 * sheet's height change ends, the focused element is scrolled back into the visible part, unless the rider has
 * scrolled it out of view since it took focus: they keep their place. Read from focus and scroll events, not from
 * the transition's first frame, which some engines dispatch late. With no transition (reduced motion) the new height
 * is laid out before focus moves, so the focus scroll suffices. Loaded after first paint (first-visit budget,
 * ADR-0035). Returns the function that removes the listeners.
 */
export function keepFocusInView(panel: HTMLElement, content: HTMLElement): () => void {
  /** The element that took focus in the content, and whether the rider has it in view. */
  let focused: Element | null = null;
  let inView = false;
  /** The sheet's height is changing: scrolls then are the resize's, not the rider's. */
  let resizing = false;

  const height = (event: TransitionEvent): boolean =>
    event.target === panel && event.propertyName === "height";
  const run = (event: TransitionEvent): void => {
    if (height(event)) resizing = true;
  };
  const cancel = (event: TransitionEvent): void => {
    if (height(event)) resizing = false;
  };
  const end = (event: TransitionEvent): void => {
    if (!height(event)) return;
    resizing = false;
    if (inView && focused !== null && focused === document.activeElement)
      focused.scrollIntoView({ block: "nearest" });
  };
  // Focus scrolls its element into view; the scroller itself is not content.
  const focus = (event: FocusEvent): void => {
    focused = event.target instanceof Element && event.target !== content ? event.target : null;
    inView = true;
  };
  const scroll = (): void => {
    if (focused === null || resizing) return;
    const own = focused.getBoundingClientRect();
    const box = content.getBoundingClientRect();
    inView = own.bottom > box.top && own.top < box.bottom;
  };

  panel.addEventListener("transitionrun", run);
  panel.addEventListener("transitioncancel", cancel);
  panel.addEventListener("transitionend", end);
  content.addEventListener("focusin", focus);
  content.addEventListener("scroll", scroll);
  return () => {
    panel.removeEventListener("transitionrun", run);
    panel.removeEventListener("transitioncancel", cancel);
    panel.removeEventListener("transitionend", end);
    content.removeEventListener("focusin", focus);
    content.removeEventListener("scroll", scroll);
  };
}
