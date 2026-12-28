/** `gallery` and `mockup`: pages with the web UI's real components, each as one HTML file. */
import path from "node:path";
import { checkStoryFiles } from "./gallery/component-files.ts";
import { checkTypes } from "./gallery/type-check.ts";
import { webPage } from "./gallery/web-page.ts";
import { save } from "./save.ts";

/**
 * Builds the component gallery: each component of the web UI with its stories, which are in
 * `lab/gallery/stories/`. Returns the path of the page. Open it with `lab.open` to see whether a
 * story fails: the lab prints what goes wrong in a page.
 */
export async function gallery(): Promise<string> {
  checkStoryFiles();
  const page = path.join(import.meta.dirname, "gallery/gallery-page.tsx");
  return save("gallery/index.html", await webPage(page, "BotDepot component gallery"));
}

/**
 * Builds a mockup from a `.tsx` file whose default export is a component. The file imports the real
 * components from `src/web/` and adds only what is new. It can also import stories and their sample
 * data. To change what the app has, put a copy of its file in the folder named after the mockup, at
 * its path from the project's root: the page uses the copy, and the app stays as it is. Returns the path of the page, in `.cache/lab/mockups/`. Fails when the file has type errors.
 */
export async function mockup(file: string): Promise<string> {
  checkTypes(file);
  const { name } = path.parse(file);
  return save(`mockups/${name}.html`, await webPage(path.resolve(file), name));
}
