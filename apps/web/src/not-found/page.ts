/** The 404 page's one script (planning#324): crops the scene on a narrow screen and runs "Go back". */

/** Narrow screens put the scene above the copy (`not-found.css`). */
export const NARROW_QUERY = "(max-width: 879px)";

/** The scene's view box: all of it when wide; when narrow, the crop around the pin and the nearest station. */
export const sceneViewBox = (narrow: boolean): string =>
  narrow ? "960 250 460 520" : "0 0 1600 1000";

/** What the page reads from `window`; a test passes its own. */
export type PageWindow = Pick<Window, "matchMedia" | "history" | "location">;

/**
 * Fits the scene to the screen now and whenever it crosses the narrow width, marking it `data-fit` (the narrow layout
 * hides it until then), and makes "Go back" return to the previous page, or go home when there is none.
 */
export function startNotFoundPage(doc: Document, win: PageWindow): void {
  const scene = doc.getElementById("scene");
  const back = doc.getElementById("back");
  if (scene === null || back === null)
    throw new Error("The 404 page has no scene or Go back button");
  const narrow = win.matchMedia(NARROW_QUERY);
  const fit = () => {
    scene.setAttribute("viewBox", sceneViewBox(narrow.matches));
    scene.setAttribute("data-fit", "");
  };
  fit();
  narrow.addEventListener("change", fit);
  back.addEventListener("click", () => {
    if (win.history.length > 1) win.history.back();
    else win.location.assign("/");
  });
}
