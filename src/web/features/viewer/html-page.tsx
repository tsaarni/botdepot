/** An HTML page in a sandboxed frame, and below it a row with the context a submitted page gives. */

import * as stylex from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import { plural } from "../../base/format.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { pageContext } from "./page-context.ts";

interface HtmlPageProps {
  /** The page's address, which has a query. */
  url: string;
  title: string;
  /** Attach the page's context to the prompt; without it, what the page posts is ignored. */
  onContext?: (text: string) => void;
  /** The context of the page that the prompt holds now; unset when it holds none. */
  attachedContext?: string;
}

/**
 * The page at `url`. Its scripts can post context at any time, also without a click, so it
 * only shows below the page, folded to leave the page its room, and the reader attaches it with BotDepot's own button.
 */
export function HtmlPage({ url, title, onContext, attachedContext }: HtmlPageProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Browsers tell a sandboxed page only the system's theme. Kept from the first render: a new
  // address would load the page again and lose what was picked in it.
  const [src] = useState(() => `${url}&theme=${document.documentElement.dataset.appearance}`);
  const [context, setContext] = useState("");
  const takesContext = Boolean(onContext);
  const added = attachedContext === context;

  // A layout effect listens before the page can run.
  useLayoutEffect(() => {
    if (!takesContext) return;
    const onMessage = (ev: MessageEvent) => {
      // The sandbox gives every page the origin "null", so only the window tells who posted.
      const page = frameRef.current?.contentWindow;
      if (!page || ev.source !== page) return;
      const text = pageContext(ev.data);
      if (text !== undefined) setContext(text);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [takesContext]);

  return (
    <>
      {/* Matches the CSP of the page's route. Never add `allow-same-origin`: with `allow-scripts`
          the page could act as the logged-in user. */}
      <iframe
        ref={frameRef}
        src={src}
        title={title}
        sandbox="allow-scripts"
        {...stylex.props(styles.frame)}
      />
      {onContext && context && (
        <section aria-label="Text from this page" {...styled("page-context", styles.context)}>
          <div {...stylex.props(styles.fold)}>
            <Disclosure
              summary={`${plural(context.split("\n").length, "line", "lines")} from this page`}
            >
              <div {...stylex.props(styles.text)}>{context}</div>
            </Disclosure>
          </div>
          <Button size="small" disabled={added} onClick={() => onContext(context)}>
            {added && <AppIcon name="check" />}
            {added ? "Added" : attachedContext === undefined ? "Add to prompt" : "Update prompt"}
          </Button>
        </section>
      )}
    </>
  );
}

const styles = stylex.create({
  frame: {
    flex: 1,
    width: "100%",
    borderWidth: 0,
    minHeight: sizes.codeHeight,
  },
  context: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.md,
    flexShrink: 0,
    paddingBlock: space.xs,
    paddingInline: space.md,
    backgroundColor: theme.surface,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  fold: {
    flex: 1,
    minWidth: 0,
  },
  text: {
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
    color: theme.text,
    fontSize: fontSize.sm,
  },
});
