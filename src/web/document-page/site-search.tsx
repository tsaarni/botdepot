/** The search field in the menu of an exported site, and its results, which the script fills in. */
import * as stylex from "@stylexjs/stylex";
import type { PageBehavior, SiteMenu } from "../../shared/document-page.ts";
import { TextInput } from "../base/controls/text-input.tsx";
import { focus } from "../base/style/focus.ts";
import { fontSize, fontWeight, radius, space, theme } from "../base/style/theme.stylex.ts";

export function SiteSearch({ index, base }: SiteMenu["search"]) {
  return (
    <search
      data-behavior={"search" satisfies PageBehavior}
      data-index={index}
      data-base={base}
      {...stylex.props(scripted.control)}
    >
      <TextInput
        value=""
        placeholder="Press / to search"
        label="Search"
        resultsId="search-results"
        onChange={() => {}}
      />
      <div
        id="search-results"
        role="listbox"
        aria-label="Search results"
        {...stylex.props(styles.results)}
      />
      <div role="status" {...stylex.props(styles.note)}>
        <span data-note="none" hidden>
          No results
        </span>
        <span data-note="common" hidden>
          This word is on most pages. Add another one.
        </span>
        <span data-note="failed" hidden>
          The search did not load
        </span>
      </div>
      <template data-hit="">
        <a
          role="option"
          aria-selected={false}
          tabIndex={-1}
          {...stylex.props(styles.hit, focus.ring)}
        >
          <span {...stylex.props(styles.title)} />
          <span {...stylex.props(styles.heading)} />
        </a>
      </template>
    </search>
  );
}

/**
 * A control in the menu that only scripts can work. It shows once the script in `<head>` runs, so
 * the menu does not move when the page has loaded.
 */
export const scripted = stylex.create({
  control: {
    display: { default: "none", ":is([data-scripted] *)": "block" },
    marginBottom: space.md,
  },
});

const styles = stylex.create({
  results: { marginInline: `calc(-1 * ${space.sm})` },
  note: { color: theme.textMuted, fontSize: fontSize.xs },
  hit: {
    display: "block",
    marginTop: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":is([aria-selected=true])": { default: theme.accentSurface, ":hover": theme.accentSurface },
    },
    overflowWrap: "anywhere",
    textDecorationLine: "none",
  },
  title: { display: "block", color: theme.text, fontWeight: fontWeight.medium },
  heading: { display: "block", color: theme.textBody, fontSize: fontSize.xs },
});
