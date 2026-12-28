/** What each page of the lab gets from the script that builds it, as JSON in the page. */
import type { ComponentFile } from "./component-files.ts";
import type { SampleData } from "./samples.ts";

/** The id of the element that holds the JSON. */
export const DATA_ELEMENT = "page-data";

export interface PageData {
  /** The files with components, by their path from the project's root. */
  components: Record<string, ComponentFile>;
  samples: SampleData;
}

/** Parses the JSON anew on each call. Fails in a page that `webPage` did not build. */
export function readData(): PageData {
  const text = document.getElementById(DATA_ELEMENT)?.textContent;
  if (!text) throw new Error("The page has no data: build it with `gallery` or `mockup`");
  return JSON.parse(text);
}
