/**
 * All fixed text of the Line screen (English only), from `screens/line-south.*` and `screens/line-north.*` of
 * handoff revision 10. Station names, the station count and the stop numbers come from the dataset, never from here.
 */
export const lineCopy = {
  eyebrow: "MRT · Dhaka Metro Rail",
  heading: "Line 6",
  stations: (count: number): string => `${count} stations`,
  span: (first: string, last: string): string => `${first} to ${last}`,
  direction: "Direction",
  towards: (terminus: string): string => `Towards ${terminus}`,
  list: (terminus: string): string => `Line 6 stations, towards ${terminus}`,
  terminus: "Terminus",
  stop: (stop: number, total: number): string => `Stop ${stop} of ${total}`,
} as const;
