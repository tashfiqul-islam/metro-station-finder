/**
 * All fixed text of the Terms and privacy screen (planning#356, English only). Each statement is a fact of the code or
 * an ADR: what goes to Google (ADR-0009), the speed reports (ADR-0019), what the browser keeps (`storage.ts`, the
 * offline worker of ADR-0024). The Google Maps notice is Google Maps Platform Terms §3.2.2(a)(i): the app includes
 * Google Maps features and content, and their use is subject to the two documents linked below.
 */
export const termsCopy = {
  eyebrow: "Metro Station Finder",
  heading: "Terms and privacy",
  intro:
    "Metro Station Finder finds the nearest Dhaka MRT Line 6 station, the walk to it and the fare. It is free. It has no accounts.",
  googleHeading: "Google Maps",
  googleIncludes: "This app includes Google Maps features and content.",
  googleSubjectTo: "Your use of Google Maps features and content is subject to the",
  googleTerms: "Google Maps End User Additional Terms of Service",
  googleAnd: "and the",
  googlePrivacy: "Google Privacy Policy",
  sentHeading: "What goes to Google",
  sent: [
    "On screens with a map, the map loads from Google when the screen opens. With Data Saver on, it waits until you ask for it. Google then receives your IP address and the address of this site.",
    "What you type in the search goes to Google to suggest places. The place you choose goes to Google to find where it is.",
    "Your position, or the place you chose, goes to Google to work out the walking route.",
    "Directions opens Google Maps with the station as the destination.",
  ],
  oursHeading: "What reaches our server",
  ours: [
    "Your position and the place you choose never reach our server.",
    "After a page loads, the app sends our server a few speed measurements: how fast the page drew, how quickly it answered a tap and how much it moved while loading. They hold no position, place or page address. Our logs keep no IP address.",
    "Cloudflare runs our server and serves the app, so it receives your IP address to answer each request.",
  ],
  deviceHeading: "On your device",
  device: [
    "The app sets no cookies.",
    "It keeps your theme, your walking pace and your recent stations in this browser. Recent stations are stations of the line only, never a place you searched.",
    "It usually keeps a copy of its own files, so it still opens without a connection.",
    "Clear recent stations in Settings, or clear this site’s data in your browser to remove everything.",
  ],
  contactHeading: "Contact",
  contactBefore: "Questions or problems: open an issue on",
  contactLink: "GitHub",
} as const;

/** The documents the Google Maps notice links (Google Maps Platform Terms §3.2.2(a)(i)), and where to reach us. */
export const termsLinks = {
  googleTerms: "https://maps.google.com/help/terms_maps/",
  googlePrivacy: "https://policies.google.com/privacy",
  issues: "https://github.com/tashfiqul-islam/metro-station-finder/issues",
} as const;
