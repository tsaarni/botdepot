/** Headings of Markdown text, each an anchor; in a document, a button quotes the section. */
import * as stylex from "@stylexjs/stylex";
import { type ComponentProps, type ReactNode, useContext } from "react";
import { headingSlug } from "../../../document/anchors.ts";
import { IdPrefixContext, StaticPageContext } from "../../base/static-page.tsx";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { useDocument } from "../../data/files/document-context.ts";
import { IconButton } from "../../ui/icon-button.tsx";

const headingHost = stylex.defaultMarker();

type HeadingTag = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

/** Extract plain text from a heading's children to build its anchor slug. */
function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return nodeText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

const styles = stylex.create({
  h1: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.xl} ${space.sm}`,
    color: theme.text,
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.tight,
  },
  h2: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.xl} ${space.sm}`,
    color: theme.text,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.snug,
  },
  h3: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.lg} ${space.xs}`,
    color: theme.text,
    fontSize: fontSize.reading,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  action: {
    display: "inline-flex",
    verticalAlign: "middle",
    marginInlineStart: space.xs,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", headingHost)]: 1,
      ":focus-within": 1,
      [when.noHover]: 1,
      [when.print]: 0,
    },
  },
});

/**
 * A component for the heading `Tag` in the look `style`. The server gives a file's heading its
 * anchor; a reply's is its slug, which other headings of the chat can share.
 */
function proseHeading(Tag: HeadingTag, style: stylex.StyleXStyles) {
  return function ProseHeading({
    children,
    "data-anchor": fileAnchor,
    ...props
  }: ComponentProps<HeadingTag> & { "data-anchor"?: string }) {
    const quoteSection = useDocument()?.quoteSection;
    const anchor = fileAnchor ?? (headingSlug(nodeText(children)) || undefined);
    // The app scrolls to anchors itself, since a chat can hold the same heading many times.
    const isStatic = useContext(StaticPageContext);
    const idPrefix = useContext(IdPrefixContext);
    return (
      <Tag
        {...props}
        {...(isStatic && { id: anchor && idPrefix + anchor })}
        data-anchor={anchor}
        {...stylex.props(style, quoteSection && headingHost)}
      >
        {children}
        {quoteSection && (
          <span {...stylex.props(styles.action)}>
            <IconButton
              variant="quiet"
              icon="quote"
              label="Quote section"
              onClick={(ev) => {
                const heading = ev.currentTarget.closest<HTMLElement>("h1, h2, h3, h4, h5, h6");
                if (heading) quoteSection(heading);
              }}
            />
          </span>
        )}
      </Tag>
    );
  };
}

export const ProseH1 = proseHeading("h1", styles.h1);
export const ProseH2 = proseHeading("h2", styles.h2);
export const ProseH3 = proseHeading("h3", styles.h3);
export const ProseH4 = proseHeading("h4", styles.h3);
export const ProseH5 = proseHeading("h5", styles.h3);
export const ProseH6 = proseHeading("h6", styles.h3);
