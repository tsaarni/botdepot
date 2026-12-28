/** What the source of the web UI says about its components, and whether the stories name them right. */
import { globSync, readFileSync } from "node:fs";

export interface ComponentFile {
  /** The components it exports. */
  names: string[];
  /** The comment at its start, in Markdown. */
  about: string;
}

/** Every file of `src/web/` that exports a component, by its path from the project's root. */
export function componentFiles(): Record<string, ComponentFile> {
  const files: Record<string, ComponentFile> = {};
  for (const file of globSync("src/web/**/*.tsx").sort()) {
    const source = readFileSync(file, "utf8");
    // Contexts and constants also start with a capital letter.
    const names = [...source.matchAll(/^export (?:function|const) ([A-Z]\w*[a-z]\w*)/gm)]
      .map(([, name = ""]) => name)
      .filter((name) => !name.endsWith("Context"));
    if (!names.length) continue;
    const [, comment = ""] = /^\/\*\*([\s\S]*?)\*\//.exec(source) ?? [];
    const about = comment
      .replace(/^\s*\* ?/gm, "")
      .replace(/\s+/g, " ")
      .trim();
    files[file.replaceAll("\\", "/")] = { names, about };
  }
  return files;
}

/** Fails when a story names a file that has no component, such as after a move. */
export function checkStoryFiles(): void {
  const components = componentFiles();
  for (const story of globSync("lab/gallery/stories/*.tsx"))
    for (const [, file = ""] of readFileSync(story, "utf8").matchAll(/"(src\/web\/[^"]+\.tsx)"/g))
      if (!components[file]) throw new Error(`${story} names ${file}, which has no component`);
}
