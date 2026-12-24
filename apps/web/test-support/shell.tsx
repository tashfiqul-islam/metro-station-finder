import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { vi } from "vitest";

import { AppShell } from "../src/shell/AppShell";
import { useToast } from "../src/shell/use-toast";

function OneToast(): null {
  const toast = useToast();
  useEffect(() => {
    toast.show({ text: "Settling" });
  }, [toast]);
  return null;
}

/**
 * Renders the shell once with a toast and lets its lazy parts (the offline chip and the toast view) resolve inside
 * act, then removes it (planning#237). React's lazy hand-off resolves after the first render even when the chunk is
 * loaded, so a synchronous test that rendered the shell or showed a toast first saw it land outside act. Call it in
 * `beforeAll`, after `IS_REACT_ACT_ENVIRONMENT` is set, with `COLD_GRAPH_MS` (`./lazy`) as the hook timeout.
 */
export async function settleShell(): Promise<void> {
  render(
    <AppShell>
      <OneToast />
    </AppShell>,
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
}
