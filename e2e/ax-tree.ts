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
  const { nodes, exposedParent } = await chromiumTree(page);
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
 * planning#243: a listbox group holds options only. For each group inside a listbox, the roles of its exposed
 * children in Chromium's computed tree (ignored nodes are looked through), leaving out the group's own label: the
 * nodes its `aria-labelledby` name source points to. A notice or an attribution row shows up as a `paragraph`.
 */
export async function chromiumGroupChildren(page: Page): Promise<string[][]> {
  const { nodes, byId, exposedParent } = await chromiumTree(page);
  type AxNode = (typeof nodes)[number];
  const exposedChildren = (node: AxNode): AxNode[] =>
    (node.childIds ?? []).flatMap((id) => {
      const child = byId.get(id);
      if (child === undefined) return [];
      return child.ignored ? exposedChildren(child) : [child];
    });
  return nodes
    .filter(
      (node) =>
        !node.ignored &&
        node.role?.value === "group" &&
        exposedParent(node)?.role?.value === "listbox",
    )
    .map((group) => {
      const labels = new Set(
        (group.name?.sources ?? [])
          .flatMap((source) => source.attributeValue?.relatedNodes ?? [])
          .map((related) => related.backendDOMNodeId),
      );
      return exposedChildren(group)
        .filter(
          (child) => child.backendDOMNodeId === undefined || !labels.has(child.backendDOMNodeId),
        )
        .map((child) => String(child.role?.value));
    });
}

/** Chromium's computed accessibility tree through CDP, with a lookup by id and the nearest exposed parent. */
async function chromiumTree(page: Page) {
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
  return { nodes, byId, exposedParent };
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

/**
 * planning#243, on every project: for each group in the list, the role of each child node other than the label its
 * `aria-labelledby` names. A text node (none is expected) is reported by its node name, `#text`.
 */
export function groupChildren(list: Locator): Promise<(string | null)[][]> {
  return list.getByRole("group").evaluateAll((groups) =>
    groups.map((group) => {
      const label = document.getElementById(group.getAttribute("aria-labelledby") ?? "");
      return [...group.childNodes]
        .filter((child) => child !== label)
        .map((child) => (child instanceof Element ? child.getAttribute("role") : child.nodeName));
    }),
  );
}
