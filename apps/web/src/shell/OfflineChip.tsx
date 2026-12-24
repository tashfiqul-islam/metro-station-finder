import type { ReactElement } from "react";

import { Icon } from "../icons/Icon";
import { wifiOff } from "../icons/shapes/wifi-off";
import { useOnline } from "../online";

import "../styles/tokens-parts.css";
import "../styles/components/offline-chip.css";

/** The chip's text (English only), here so it loads with the chip. */
const OFFLINE = "Offline";

/**
 * The offline chip: "Offline" with the `wifi-off` icon while the browser reports no connection. A status, not a
 * control: not focusable and not a live region of its own, so the offline notice's polite region is the one
 * announcement.
 */
export default function OfflineChip(): ReactElement | null {
  return useOnline() ? null : (
    <span className="offline-chip">
      <Icon icon={wifiOff} size={14} />
      {OFFLINE}
    </span>
  );
}
