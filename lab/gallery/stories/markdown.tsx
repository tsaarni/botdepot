/** Stories of what agents write: Markdown and figures, compiled by `samples.ts`. */
import { Markdown } from "../../../src/web/views/markdown/markdown-renderer.tsx";
import { readData } from "../data.ts";
import type { MarkdownSample } from "../samples.ts";
import type { Story, StoryGroup } from "../story.tsx";

const { blocks } = readData().samples;

const story = (sample: MarkdownSample, file: string, more?: Partial<Story>): Story => ({
  file,
  wide: true,
  show: () => <Markdown blocks={blocks[sample]} />,
  ...more,
});

export const markdownStories: StoryGroup = {
  id: "markdown",
  title: "Markdown and figures",
  folders: ["src/web/views/markdown", "src/web/views/diagram"],
  stories: [
    story("headings", "src/web/views/markdown/heading.tsx", { title: "Headings and text" }),
    story("alerts", "src/web/views/markdown/blockquote.tsx"),
    story("badges", "src/web/views/markdown/markdown-renderer.tsx", {
      title: "Badges and icons in text",
    }),
    story("code", "src/web/views/markdown/markdown-renderer.tsx", { title: "Code block" }),
    story("table", "src/web/views/markdown/markdown-renderer.tsx", { title: "Table" }),
    story("math", "src/web/views/markdown/markdown-renderer.tsx", { title: "Math" }),
    story("tree", "src/web/views/markdown/file-tree.tsx"),
    story("columns", "src/web/views/markdown/columns.tsx"),
    story("diagram", "src/web/views/diagram/diagram.tsx", { hint: "Press Next, or click a step." }),
  ],
};
