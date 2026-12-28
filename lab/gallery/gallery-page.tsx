/** The page of the component gallery: the stories by group, with a search and a theme switch. */
import * as stylex from "@stylexjs/stylex";
import { Component, type ReactNode, useState } from "react";
import {
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  sizes,
  space,
  theme,
} from "../../src/web/base/style/theme.stylex.ts";
import { applyColorScheme } from "../../src/web/data/state/appearance.ts";
import { InlineError } from "../../src/web/ui/inline-error.tsx";
import { SegmentedControl } from "../../src/web/ui/segmented-control.tsx";
import { TextInput } from "../../src/web/ui/text-input.tsx";
import { readData } from "./data.ts";
import { appStories } from "./stories/app.tsx";
import { featureStories } from "./stories/features.tsx";
import { markdownStories } from "./stories/markdown.tsx";
import { uiStories } from "./stories/ui.tsx";
import { viewStories } from "./stories/views.tsx";
import type { Story, StoryGroup } from "./story.tsx";

const { components } = readData();
const groups: StoryGroup[] = [uiStories, viewStories, markdownStories, featureStories, appStories];

type Scheme = "light" | "dark";

/** The files that a story shows. */
const shown = new Set(
  groups.flatMap(({ stories }) => stories.flatMap(({ file, covers = [] }) => [file, ...covers])),
);

/** The files of a group that no story shows. */
function filesWithoutStory({ folders }: StoryGroup): string[] {
  return Object.keys(components).filter(
    (file) => folders.some((folder) => file.startsWith(`${folder}/`)) && !shown.has(file),
  );
}

export default function GalleryPage() {
  const [scheme, setScheme] = useState<Scheme>(() =>
    document.documentElement.dataset.appearance === "light" ? "light" : "dark",
  );
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const matches = (file: string, title = "") => {
    const { names = [], about = "" } = components[file] ?? {};
    return [file, title, about, ...names].join(" ").toLowerCase().includes(words);
  };
  const found = groups
    .map((group) => ({
      ...group,
      stories: group.stories.filter(
        ({ file, title, covers = [] }) =>
          matches(file, title) || covers.some((other) => matches(other)),
      ),
      others: filesWithoutStory(group).filter((file) => matches(file)),
    }))
    .filter(({ stories, others }) => stories.length + others.length > 0);

  return (
    <main {...stylex.props(s.page)}>
      <h1 {...stylex.props(s.title)}>BotDepot component gallery</h1>
      <div {...stylex.props(s.bar)}>
        <div {...stylex.props(s.search)}>
          <TextInput
            label="Find a component"
            placeholder="Find a component or file"
            value={query}
            onChange={setQuery}
          />
        </div>
        <SegmentedControl
          label="Theme"
          value={scheme}
          onChange={(value) => {
            applyColorScheme(value);
            setScheme(value);
          }}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </div>
      {found.map(({ id, title, stories, others }) => (
        <section key={id} id={id}>
          <h2 {...stylex.props(s.groupTitle)}>{title}</h2>
          <div {...stylex.props(s.grid)}>
            {stories.map((story) => (
              <StoryCard key={`${story.file} ${story.title}`} story={story} />
            ))}
          </div>
          {others.length > 0 && (
            <>
              <h3 {...stylex.props(s.othersTitle)}>Without a story</h3>
              <div {...stylex.props(s.grid)}>
                {others.map((file) => (
                  <About key={file} file={file} />
                ))}
              </div>
            </>
          )}
        </section>
      ))}
      {!found.length && <p>No component matches “{query}”.</p>}
    </main>
  );
}

function StoryCard({ story }: { story: Story }) {
  const { file, title, covers = [], hint, wide, show: Sample } = story;
  return (
    <article {...stylex.props(s.card, wide && s.wide)}>
      <About file={file} title={title} />
      {hint && <p {...stylex.props(s.text)}>{hint}</p>}
      {covers.length > 0 && (
        <p {...stylex.props(s.text)}>
          Also shows {covers.flatMap((other) => components[other]?.names ?? []).join(", ")}.
        </p>
      )}
      <Guard file={file}>
        <div {...stylex.props(s.sample)}>
          <Sample />
        </div>
      </Guard>
    </article>
  );
}

/** The name, file, and description of a component. */
function About({ file, title }: { file: string; title?: string }) {
  const component = components[file];
  return (
    <div {...stylex.props(s.card)}>
      <h3 {...stylex.props(s.name)}>{title ?? component?.names.join(", ")}</h3>
      <code {...stylex.props(s.file)}>{file}</code>
      <p {...stylex.props(s.text)}>
        {component?.about.split(/(`[^`]+`)/).map((part, at) =>
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed text never move
          part.startsWith("`") ? <code key={at}>{part.slice(1, -1)}</code> : part,
        )}
      </p>
    </div>
  );
}

/** Keeps a sample that fails from taking the page down. */
class Guard extends Component<{ file: string; children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    console.error(`The story of ${this.props.file} failed: ${error.message}`);
  }
  override render() {
    const { error } = this.state;
    return error ? (
      <InlineError>This story failed: {error.message}</InlineError>
    ) : (
      this.props.children
    );
  }
}

const s = stylex.create({
  page: {
    maxWidth: sizes.pageMaxWidth,
    marginInline: "auto",
    paddingInline: space.xl,
    paddingBlock: space.xl,
    fontSize: fontSize.sm,
  },
  title: { fontSize: fontSize.xl, lineHeight: lineHeight.tight, color: theme.text, marginBlock: 0 },
  bar: {
    position: "sticky",
    top: 0,
    zIndex: layer.header,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.md,
    paddingBlock: space.md,
    backgroundColor: theme.canvas,
  },
  search: { flexGrow: 1, flexBasis: sizes.popoverWidth },
  groupTitle: {
    fontSize: fontSize.xl,
    color: theme.text,
    marginBlockStart: space.xl2,
    marginBlockEnd: space.lg,
  },
  othersTitle: {
    fontSize: fontSize.base,
    color: theme.textMuted,
    marginBlockStart: space.xl2,
    marginBlockEnd: space.md,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${sizes.popoverWidth}), 1fr))`,
    columnGap: space.xl,
    rowGap: space.xl2,
    alignItems: "start",
  },
  card: { minWidth: 0 },
  wide: { gridColumn: "1 / -1" },
  name: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    color: theme.text,
    marginBlock: 0,
    overflowWrap: "anywhere",
  },
  file: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
    overflowWrap: "anywhere",
  },
  text: { maxWidth: sizes.textWidth, marginBlockStart: space.xs, marginBlockEnd: 0 },
  // Markdown takes its sizes from the container that the app calls `reading`.
  sample: {
    marginBlockStart: space.md,
    maxWidth: sizes.frameWidth,
    containerName: "reading",
    containerType: "inline-size",
  },
});
