/**
 * Keyboard focus was on a toast control that is about to go. The panel's scroll area takes it, except while the sheet
 * peeks: little of that area shows then, so the sheet's grip, a visible control, takes it. From 768 px the handle is
 * not drawn; then the `main` panel takes it, through a programmatic `tabindex="-1"`.
 */
export function handOffFocus(): void {
  const peeking = document.querySelector(".app")?.getAttribute("data-snap") === "peek";
  if (!peeking) {
    document.querySelector<HTMLElement>(".panel__scroll")?.focus();
    return;
  }
  const grip = document.querySelector<HTMLElement>(".panel__grip");
  grip?.focus();
  if (document.activeElement === grip) return;
  const panel = document.querySelector<HTMLElement>("main.panel");
  panel?.setAttribute("tabindex", "-1");
  panel?.focus();
}
