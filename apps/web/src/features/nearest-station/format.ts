const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
/** Kilometres with one decimal and a thousands separator (planning#336): "1,234.5". */
const oneDecimal = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
/** At most one decimal, with a thousands separator: "25", "1.5", "1,000". */
const upToOneDecimal = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

/**
 * A straight-line distance that is an estimate (the device position is a circle, not a point): metres to the
 * nearest 10 below 1 km (never "0 m"), else kilometres with one decimal. The caller adds "about".
 */
export function formatEstimate(km: number): string {
  // Not a number (never from the dataset): no figure rather than "NaN m".
  if (!Number.isFinite(km)) return "";
  const tens = Math.max(10, Math.round((km * 1000) / 10) * 10);
  return tens < 1000 ? `${tens} m` : `${oneDecimal.format(Math.round(km * 10) / 10)} km`;
}

/**
 * An accuracy radius for the rough-location message, always approximate: "about 20 m" below 1 km, else
 * "about 25 km" (at most one decimal), and "more than 1,000 km" from 1000 km up.
 */
export function formatAccuracy(meters: number): string {
  if (meters >= 1_000_000) return `more than ${upToOneDecimal.format(1000)} km`;
  const whole = Math.round(meters);
  if (whole < 1000) return `about ${whole} m`;
  const km = Math.round(meters / 100) / 10;
  return `about ${upToOneDecimal.format(km)} km`;
}

/** Whole minutes, at least 1, with hours from 60: "15 min", "1 hr", "1 hr 5 min" (planning#372). */
export function formatMinutes(seconds: number): string {
  const total = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes} min`;
  return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;
}

/** "8 September 2022" from an ISO 8601 date (no time zone shift). */
export function formatIsoDate(iso: string): string {
  return dateFormat.format(new Date(`${iso}T00:00:00Z`));
}
