import type { Locator, Page } from "@playwright/test";

/**
 * Chromium's own accessibility tree, which a screen reader hears; Playwright's role queries are computed from the
 * DOM and can differ (Chromium exposes options inside a `<fieldset>` as `generic`). Returns one
 * `[group role, group name, list role]` row per exposed option, with names in lower case because CSS upper-cases
 * group labels.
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
 * A listbox group holds options only. For each group inside a listbox, the roles of its exposed children in
 * Chromium's tree, without the group's own label. A notice or attribution row shows up as a `paragraph`.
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
 * The role of each option's parent element. Playwright offers no computed tree on Firefox and WebKit, so this is
 * the check there: the parent must be an explicit `group` or the `listbox` itself.
 */
export function optionContexts(list: Locator): Promise<(string | null | undefined)[]> {
  return list
    .getByRole("option")
    .evaluateAll((options) => options.map((option) => option.parentElement?.getAttribute("role")));
}

/**
 * For each group in the list, the role of each child node other than its label. A text node, which no group should
 * have, is reported as `#text`.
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
