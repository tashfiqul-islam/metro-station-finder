import type { ReactElement } from "react";

interface PriceProps {
  /** Fare in taka (BDT). */
  readonly amount: number;
}

/**
 * A fare with the taka sign. The sign is not in the Latin font subset and screen readers read it inconsistently, so
 * the visible text is hidden from them and replaced by "<amount> taka".
 */
export function Price({ amount }: PriceProps): ReactElement {
  return (
    <>
      <span aria-hidden="true">৳{amount}</span>{" "}
      <span className="visually-hidden">{amount} taka</span>
    </>
  );
}
