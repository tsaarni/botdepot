/** `webPage`: builds a React component, with the web UI's styles and fonts, into one HTML file. */
import path from "node:path";
import { build, type Plugin } from "vite";
import { webPlugins } from "../../vite.web-plugins.ts";
import { componentFiles } from "./component-files.ts";
import { DATA_ELEMENT, type PageData } from "./data.ts";
import { sampleData } from "./samples.ts";

const ENTRY = "virtual:lab-page";

/** The HTML of a page that shows the default export of `component`, a path of a `.tsx` file. */
export async function webPage(component: string, title: string): Promise<string> {
  const result = await build({
    configFile: false,
    root: path.join(import.meta.dirname, "../.."),
    logLevel: "warn",
    plugins: [webPlugins(), entry(component)],
    build: {
      write: false,
      modulePreload: false,
      // Fonts too, since the page is one file.
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      // Without `cssCodeSplit`, Vite makes the stylesheet after StyleX looks for it to add its rules.
      cssCodeSplit: true,
      chunkSizeWarningLimit: Number.MAX_SAFE_INTEGER,
      rolldownOptions: { input: ENTRY, output: { codeSplitting: false } },
    },
  });
  if (!("output" in result)) throw new Error("webPage: Vite built no single output");
  const scripts: string[] = [];
  const styles: string[] = [];
  for (const file of result.output) {
    if (file.type === "chunk") scripts.push(file.code);
    else if (file.fileName.endsWith(".css")) styles.push(String(file.source));
    else throw new Error(`webPage: ${file.fileName} is not inside the page`);
  }
  const code = scripts
    .join("\n")
    .replace(/<\/script/gi, "<\\/script")
    .replace(/<!--/g, "<\\!--");
  const data: PageData = { components: componentFiles(), samples: await sampleData() };
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</title>
<style>${styles.join("\n")}</style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="${DATA_ELEMENT}">${json}</script>
<script type="module">${code}</script>
</body>
</html>
`;
}

/** The module that mounts `component`. */
function entry(component: string): Plugin {
  const mount = path.join(import.meta.dirname, "mount.tsx");
  return {
    name: "botdepot-lab-page",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === ENTRY) return `\0${ENTRY}`;
      if (id === "./use-app-route.ts" && importer?.endsWith("/src/web/app/app.tsx"))
        return path.join(import.meta.dirname, "sample-route.ts");
      return undefined;
    },
    load: (id) =>
      id === `\0${ENTRY}`
        ? `import { mount } from ${JSON.stringify(mount)};
import Page from ${JSON.stringify(component)};
mount(Page);`
        : undefined,
  };
}
