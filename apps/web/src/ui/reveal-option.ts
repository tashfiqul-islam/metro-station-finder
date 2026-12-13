/**
 * Scrolls a combobox's active option into its list, the least needed ("nearest"); a browser without the method just
 * skips it. Shared by the one search field (METRO-163) and Route and fare's station picker (planning#190).
 */
export function revealOption(id: string): void {
  const node = document.getElementById(id);
  if (typeof node?.scrollIntoView === "function") node.scrollIntoView({ block: "nearest" });
}
