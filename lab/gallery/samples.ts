/** `sampleData`: Markdown, code, a diff, and files for the stories, compiled as the server does it. */
import { readFileSync } from "node:fs";
import type { CompiledBlock } from "../../src/protocol/ws-ui.ts";
import {
  computeHighlightedDiff,
  highlightCodeLines,
} from "../../src/server/documents/highlight.ts";
import { compileMarkdownFile } from "../../src/server/documents/markdown.ts";
import { sampleWorkspace } from "./sample-workspace.ts";

const markdown = {
  reply: `The top bar now shows the team:

- **A pill** with a dot per member
- **A menu** that adds and removes members, with [the app's button](src/web/ui/button.tsx#L23-L40)

The design is in [team-menu.mdx](docs/team-menu.mdx).

All tests pass.
`,
  earlierReply: `It sets [aria-checked](src/web/ui/switch.tsx#L18) on [a plain button](src/web/ui/switch.tsx#L15-L24), so that screen readers announce it.
`,
  headings: `## Section heading

Body text with **strong**, *emphasis*, \`inline code\`, and a [link](https://example.com).

### Smaller heading

- One item
- [x] A done task
- [ ] An open task
`,
  alerts: `> [!NOTE]
> A note.

> [!TIP]
> A tip.

> [!IMPORTANT]
> Something important.

> [!WARNING]
> A warning.

> [!CAUTION]
> A caution.

> A plain quote.
`,
  badges: `<Badge>muted</Badge> <Badge tone="accent">accent</Badge> <Badge tone="success">success</Badge> <Badge tone="warning">warning</Badge> <Badge tone="error">error</Badge>

<Badge tone="success" dot>Ready</Badge> <Badge tone="warning" dot="hollow">Waiting</Badge> <Badge tone="accent" dot="pulse">Running</Badge>

Icons in text: <Icon name="rocket" /> <Icon name="shield-check" /> <Icon name="database" /> and more.
`,
  table: `| Layer | Folder | Knows sessions |
|---|---|---|
| UI kit | \`ui\` | no |
| Shared views | \`views\` | yes |
`,
  code: `\`\`\`ts
export function greet(name: string) {
  return "Hello, " + name;
}
\`\`\`
`,
  math: `$$
W = \\frac{\\rho}{\\mu (1 - \\rho)}
$$
`,
  tree: `<FileTree>

- src/web/
  - **base/** tokens and hooks
  - ui/
  - views/
    - code/
    - markdown/
  - features/
  - app/

</FileTree>
`,
  columns: `<Columns>
<Panel label="Before">

\`\`\`ts
const user = await db.get(id);
\`\`\`

</Panel>
<Panel label="After">

\`\`\`ts
const user = await cache.get(id);
\`\`\`

</Panel>
</Columns>
`,
  diagram: `<Diagram id="layers" caption="Layers of src/web. A layer uses only those below it.">

\`\`\`json
{
  "grid": ["app features views ui base", ". . . data ."],
  "nodes": {"app": "app", "features": "features", "views": "views", "ui": "ui", "data": "data", "base": "base"},
  "edges": ["app -> features", "features -> views", "views -> ui", "views -> data", "ui -> base", "data -> base"],
  "steps": [
    {"focus": "app", "text": "The shell imports the features."},
    {"focus": "views", "text": "What several features show."},
    {"focus": "ui", "text": "The UI kit knows nothing about BotDepot."}
  ]
}
\`\`\`

</Diagram>
`,
};

export type MarkdownSample = keyof typeof markdown;
export type SampleData = Awaited<ReturnType<typeof sampleData>>;

/** The file whose lines the code stories show. */
const CODE_FILE = "src/web/ui/switch.tsx";
const manifest = (version: string) => `{\n  "name": "botdepot",\n  "version": "${version}"\n}\n`;

/** Compiles the samples. Fails when the compiler finds a problem in one. */
export async function sampleData() {
  const blocks = {} as Record<MarkdownSample, CompiledBlock[]>;
  for (const [name, source] of Object.entries(markdown)) {
    const compiled = await compileMarkdownFile(source, "mdx");
    if (compiled.problems.length)
      throw new Error(`Sample "${name}": ${JSON.stringify(compiled.problems)}`);
    blocks[name as MarkdownSample] = compiled.blocks;
  }
  const code = await highlightCodeLines(readFileSync(CODE_FILE, "utf8"), "tsx", {
    startLine: 13,
    endLine: 29,
  });
  const diff = await computeHighlightedDiff("package.json", manifest("0.1.0"), manifest("0.2.0"));
  const files = await sampleWorkspace({
    "package.json": manifest("0.2.0"),
    "docs/team-menu.mdx": `# Team menu\n\n${markdown.headings}\n${markdown.table}\n${markdown.diagram}`,
  });
  return { blocks, code: { path: CODE_FILE, ...code }, diff, files };
}
