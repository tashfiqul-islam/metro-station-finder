import { stopText } from "../../stations/stop";

/** All fixed text of the Line screen. Station names, the count and the stop numbers come from the dataset. */
export const lineCopy = {
  eyebrow: "MRT · Dhaka Metro Rail",
  heading: "Line 6",
  stations: (count: number): string => `${count} stations`,
  span: (first: string, last: string): string => `${first} to ${last}`,
  direction: "Direction",
  towards: (terminus: string): string => `Towards ${terminus}`,
  list: (terminus: string): string => `Line 6 stations, towards ${terminus}`,
  terminus: "Terminus",
  stop: stopText,
} as const;
