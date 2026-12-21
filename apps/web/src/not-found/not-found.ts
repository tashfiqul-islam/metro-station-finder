/**
 * The 404 page's entry (planning#324): its stylesheet and its script, built apart from the app by
 * `scripts/build/not-found-page.ts`, so the page loads none of the app and the app none of it.
 */
import "./not-found.css";
import { startNotFoundPage } from "./page";

startNotFoundPage(document, window);
