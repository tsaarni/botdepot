/** The contents of an exported page: links to its headings, beside the text where the page is wide. */
import * as stylex from "@stylexjs/stylex";
import type { PageArticle, PageBehavior } from "../../shared/document-page.ts";
import { looks } from "../base/controls/looks.ts";
import { focus } from "../base/style/focus.ts";
import { fontSize, lineHeight, radius, space, theme, when } from "../base/style/theme.stylex.ts";

export function PageContents({ contents }: { contents: NonNullable<PageArticle["contents"]> }) {
  return (
    <nav
      aria-label="On this page"
      data-behavior={"contents" satisfies PageBehavior}
      {...stylex.props(styles.contents)}
    >
      <div {...stylex.props(looks.caps, styles.title)}>On this page</div>
      <ul {...stylex.props(styles.list)}>
        {contents.map(({ title, href, nested }) => (
          <li key={href}>
            <a href={href} {...stylex.props(styles.link, nested && styles.nested, focus.ring)}>
              {title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Room for the menu, the text column, and the contents. */
const wide = "@media (min-width: 1200px)";

export const withContents = stylex.create({
  columns: {
    display: { default: "block", [wide]: "grid", [when.print]: "block" },
    gridTemplateColumns: "minmax(0, 1fr) 200px",
    columnGap: space.xl2,
  },
});

const styles = stylex.create({
  contents: {
    boxSizing: "border-box",
    display: { default: "none", [wide]: "block", [when.print]: "none" },
    position: "sticky",
    top: 0,
    alignSelf: "start",
    maxHeight: "100vh",
    overflowY: "auto",
    paddingBlock: space.xl,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  title: { marginBottom: space.sm, paddingInline: space.sm },
  list: { margin: 0, paddingInlineStart: 0, listStyleType: "none" },
  link: {
    display: "block",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.sm,
    color: {
      default: theme.textMuted,
      ":hover": theme.text,
      ":is([aria-current=location])": theme.accentStrong,
    },
    overflowWrap: "anywhere",
    textDecorationLine: "none",
  },
  nested: { paddingInlineStart: space.lg },
});
