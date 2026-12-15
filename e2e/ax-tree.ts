import type { Locator, Page } from "@playwright/test";

/**
 * planning#242: Chromium exposed listbox options inside a `<fieldset>` as `generic`, so a screen reader heard a
 * listbox with 0 options while Playwright's own role queries, computed from the DOM, still found them.
 *
 * `chromiumOptionTree` reads Chromium's computed accessibility tree through CDP, which is what a screen reader
 * reads, and returns one `[group role, group name, list role]` row per exposed option. Ignored nodes are skipped, as
 * assistive technology skips them. Names are lower-cased because group labels are upper-cased by CSS.
 */
export async function chromiumOptionTree(page: Page): Promise<string[][]> {
  const cdp = await page.context().newCDPSession(page);
  let nodes: Awaited<ReturnType<typeof cdp.send<"Accessibility.getFullAXTree">>>["nodes"];
  try {
    ({ nodes } = await cdp.send("Accessibility.getFullAXTree"));
  } finally {
    await cdp.detach();
  }
  type AxNode = (typeof nodes)[number];
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const exposedParent = (node: AxNode | undefined): AxNode | undefined => {
    let parent = node?.parentId === undefined ? undefined : byId.get(node.parentId);
    while (parent?.ignored === true) {
      parent = parent.parentId === undefined ? undefined : byId.get(parent.parentId);
    }
    return parent;
  };
  return nodes
    .filter((node) => !node.ignored && node.role?.value === "option")
    .map((option) => {
      const group = exposedParent(option);
      return [
        String(group?.role?.value),
        String(group?.name?.value).toLowerCase(),
        String(exposedParent(group)?.role?.value),
      ];
    });
}

/**
 * Firefox and WebKit offer Playwright no computed tree, so on every project the role of each option's parent
 * element is read too: the ARIA pattern requires an explicit `group` (or the `listbox` itself) there.
 */
export function optionContexts(list: Locator): Promise<(string | null | undefined)[]> {
  return list
    .getByRole("option")
    .evaluateAll((options) => options.map((option) => option.parentElement?.getAttribute("role")));
}
