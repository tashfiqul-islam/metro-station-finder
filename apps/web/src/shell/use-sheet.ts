import { useContext } from "react";

import { SheetContext } from "./AppShell";
import type { Sheet } from "./AppShell";

/** The sheet state for a slice. Throws outside `AppShell`, so a misplaced slice fails visibly. */
export function useSheet(): Sheet {
  const sheet = useContext(SheetContext);
  if (sheet === null) throw new Error("useSheet needs AppShell");
  return sheet;
}
