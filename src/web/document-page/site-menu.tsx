/** The menu of an exported site, and the links to the pages before and after one. */
import * as stylex from "@stylexjs/stylex";
import type { PageBehavior, PageLink, SiteMenu } from "../../shared/document-page.ts";
import { focus } from "../base/style/focus.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
  when,
} from "../base/style/theme.stylex.ts";
import { SegmentedControl } from "../ui/segmented-control.tsx";
import { SiteSearch, scripted } from "./site-search.tsx";

/**
 * The titles of all pages by section, beside the page. Where the page is narrow they fold under
 * "Pages" above it, without a script. A browser too old to unfold them on a wide page
 * (`::details-content`, 2025) keeps them folded there. `folder` is false for the menu of one file.
 */
export function Menu({ menu, folder }: { menu: SiteMenu; folder: boolean }) {
  return (
    <aside {...stylex.props(styles.menu)}>
      {menu.title && (
        <a href={menu.home} {...stylex.props(styles.siteTitle, focus.ring)}>
          {menu.title}
        </a>
      )}
      <SiteSearch {...menu.search} />
      <ThemeSwitch />
      <details {...stylex.props(styles.fold)}>
        <summary {...stylex.props(styles.summary, focus.ring)}>Pages</summary>
        <nav
          aria-label="Pages"
          data-menu=""
          data-behavior={folder ? ("menu" satisfies PageBehavior) : undefined}
        >
          {menu.sections.map((section, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Sections are positional.
            <section key={i} {...stylex.props(styles.section)}>
              {section.title && <div {...stylex.props(styles.sectionTitle)}>{section.title}</div>}
              <ul {...stylex.props(styles.list)}>
                {section.pages.map((page) => (
                  <li key={page.href}>
                    <a
                      href={page.href}
                      aria-current={page.current ? "page" : undefined}
                      {...stylex.props(styles.page, focus.ring)}
                    >
                      {page.title}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
      </details>
    </aside>
  );
}

/** The options are in the order that the script expects. */
function ThemeSwitch() {
  return (
    <div data-behavior={"theme" satisfies PageBehavior} {...stylex.props(scripted.control)}>
      <SegmentedControl
        label="Theme"
        value="system"
        options={[
          { value: "system", label: "System" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={() => {}}
      />
    </div>
  );
}

export function Neighbors({ previous, next }: { previous?: PageLink; next?: PageLink }) {
  if (!previous && !next) return null;
  return (
    <nav aria-label="Previous and next page" {...stylex.props(styles.neighbors)}>
      {previous && (
        <a rel="prev" href={previous.href} {...stylex.props(styles.neighbor, focus.ring)}>
          <span {...stylex.props(styles.direction)}>Previous</span>
          {previous.title}
        </a>
      )}
      {next && (
        <a rel="next" href={next.href} {...stylex.props(styles.neighbor, styles.next, focus.ring)}>
          <span {...stylex.props(styles.direction)}>Next</span>
          {next.title}
        </a>
      )}
    </nav>
  );
}

const wide = "@media (min-width: 1000px)";
/** Browsers that can show the content of closed `<details>`. */
const unfolds = "@supports selector(::details-content)";

const styles = stylex.create({
  menu: {
    boxSizing: "border-box",
    display: { default: "block", [when.print]: "none" },
    position: { default: "static", [wide]: "sticky" },
    top: 0,
    flexShrink: 0,
    width: { default: "auto", [wide]: "260px" },
    height: { default: "auto", [wide]: "100vh" },
    overflowY: { default: "visible", [wide]: "auto" },
    paddingBlock: { default: space.md, [wide]: space.xl2 },
    paddingInline: space.lg,
    borderColor: theme.border,
    borderStyle: "solid",
    borderWidth: 0,
    borderInlineEndWidth: { default: 0, [wide]: 1 },
    borderBottomWidth: { default: 1, [wide]: 0 },
    backgroundColor: theme.surface,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
  },
  siteTitle: {
    display: "block",
    marginBottom: space.md,
    borderRadius: radius.sm,
    color: theme.text,
    fontSize: fontSize.reading,
    fontWeight: fontWeight.semibold,
    textDecorationLine: "none",
  },
  fold: {
    "::details-content": { contentVisibility: { default: null, [wide]: "visible" } },
  },
  summary: {
    display: { default: "list-item", [unfolds]: { default: "list-item", [wide]: "none" } },
    borderRadius: radius.sm,
    color: theme.text,
    cursor: "pointer",
  },
  section: { marginTop: { default: space.md, ":first-child": space.sm } },
  sectionTitle: {
    marginBottom: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
  },
  list: { margin: 0, paddingInlineStart: 0, listStyleType: "none" },
  page: {
    display: "block",
    marginInline: `calc(-1 * ${space.sm})`,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    color: {
      default: theme.textBody,
      ":hover": theme.text,
      ":is([aria-current=page])": theme.accentStrong,
    },
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":is([aria-current=page])": theme.accentSurface,
    },
    overflowWrap: "anywhere",
    textDecorationLine: "none",
  },
  neighbors: {
    display: { default: "flex", [when.print]: "none" },
    flexWrap: "wrap",
    gap: space.md,
    marginTop: space.xl2,
    paddingTop: space.lg,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  neighbor: {
    borderRadius: radius.sm,
    color: { default: theme.text, ":hover": theme.accent },
    fontSize: fontSize.sm,
    textDecorationLine: "none",
  },
  next: { marginInlineStart: "auto", textAlign: "end" },
  direction: { display: "block", color: theme.textMuted, fontSize: fontSize.xs },
});
