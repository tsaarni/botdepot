/** An HTML page in a sandboxed frame, and below it rows with the errors and the context of a submitted page. */

import * as stylex from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import { plural } from "../../base/format.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { pageContext, pageError } from "./page-context.ts";

/** The most errors shown; the first ones tell the cause. */
const MAX_ERRORS = 10;

/** What a page gives the prompt: what its user did in it, or the errors it had. */
export type PageText = "context" | "errors";

interface HtmlPageProps {
  /** The page's address, which has a query. */
  url: string;
  title: string;
  /** Attach a text of the page to the prompt; without it, what the page posts is ignored. */
  onAttach?: (what: PageText, text: string) => void;
  /** The context of the page that the prompt holds now; unset when it holds none. */
  attachedContext?: string;
  /** The same for the page's errors. */
  attachedErrors?: string;
}

/**
 * The page at `url`. Its scripts can post at any time, also without a click, so what they post only
 * shows below the page, folded to leave the page its room, and the reader attaches it with
 * BotDepot's own button. Errors never stop the page.
 */
export function HtmlPage({ url, title, onAttach, attachedContext, attachedErrors }: HtmlPageProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Browsers tell a sandboxed page only the system's theme. Kept from the first render: a new
  // address would load the page again and lose what was picked in it.
  const [src] = useState(() => `${url}&theme=${document.documentElement.dataset.appearance}`);
  const [context, setContext] = useState("");
  const [errors, setErrors] = useState<readonly string[]>([]);
  const takesText = Boolean(onAttach);

  // A layout effect listens before the page can run.
  useLayoutEffect(() => {
    if (!takesText) return;
    const onMessage = (ev: MessageEvent) => {
      // The sandbox gives every page the origin "null", so only the window tells who posted.
      const page = frameRef.current?.contentWindow;
      if (!page || ev.source !== page) return;
      const text = pageContext(ev.data);
      if (text !== undefined) setContext(text);
      const error = pageError(ev.data);
      if (error === undefined) return;
      setErrors((old) => (old.length >= MAX_ERRORS || old.includes(error) ? old : [...old, error]));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [takesText]);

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
      {onAttach && errors.length > 0 && (
        <PageRow
          label="Errors in this page"
          icon="warning"
          summary={`${plural(errors.length, "error", "errors")} in this page`}
          text={errors.join("\n")}
          attached={attachedErrors}
          onAttach={(text) => onAttach("errors", text)}
        />
      )}
      {onAttach && context && (
        <PageRow
          label="Text from this page"
          icon="interaction"
          summary={`${plural(context.split("\n").length, "line", "lines")} from this page`}
          text={context}
          attached={attachedContext}
          onAttach={(text) => onAttach("context", text)}
        />
      )}
    </>
  );
}

/**
 * A folded text of the page and the button that attaches it to the prompt. Once dismissed, it stays
 * away until the page gives another text.
 */
function PageRow({
  label,
  icon,
  summary,
  text,
  attached,
  onAttach,
}: {
  label: string;
  icon: "warning" | "interaction";
  summary: string;
  text: string;
  /** What the prompt holds now in its place. */
  attached: string | undefined;
  onAttach: (text: string) => void;
}) {
  const [dismissed, setDismissed] = useState<string>();
  const added = attached === text;
  if (dismissed === text) return null;
  return (
    <section aria-label={label} {...styled("page-context", styles.context)}>
      <div {...stylex.props(styles.fold)}>
        <Disclosure
          summary={
            <span {...stylex.props(styles.summary)}>
              <span {...stylex.props(styles.icon, icon === "warning" && styles.warning)}>
                <AppIcon name={icon} />
              </span>
              {summary}
            </span>
          }
        >
          <div {...stylex.props(styles.text)}>{text}</div>
        </Disclosure>
      </div>
      <Button size="small" disabled={added} onClick={() => onAttach(text)}>
        {added && <AppIcon name="check" />}
        {added ? "Added" : attached === undefined ? "Add to prompt" : "Update prompt"}
      </Button>
      <IconButton label="Dismiss" icon="close" size="small" onClick={() => setDismissed(text)} />
    </section>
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
    gap: space.sm,
    flexShrink: 0,
    paddingBlock: space.xs,
    paddingInline: space.md,
    backgroundColor: theme.surface,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  summary: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
  },
  icon: {
    display: "inline-flex",
  },
  warning: {
    color: theme.warning,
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
