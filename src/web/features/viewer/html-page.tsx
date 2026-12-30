/** An HTML page in a sandboxed frame, and below it rows with the errors and the context of a submitted page. */

import * as stylex from "@stylexjs/stylex";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { plural } from "../../base/format.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { pageTexts } from "../../data/state/page-texts.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { pageContext, pageError } from "./page-context.ts";

/** The most errors shown; the first ones tell the cause. */
const MAX_ERRORS = 10;

/** What a page gives the prompt: what its user did in it now or on earlier visits, or its errors. */
export type PagePart = "context" | "errors" | "earlier";

interface HtmlPageProps {
  /** The page's address, which has a query. */
  url: string;
  title: string;
  /** Attach a text of the page to the prompt; without it, what the page posts is ignored. */
  onAttach?: (part: PagePart, text: string) => void;
  /** The texts of the page that the prompt holds now. */
  attached?: Partial<Record<PagePart, string>>;
}

/**
 * The page at `url`. Its scripts can post at any time, also without a click, so what they post only
 * shows below the page, folded to leave the page its room, and the reader attaches it with
 * BotDepot's own button. Errors never stop the page. Context that the reader neither attached nor
 * dismissed is kept for the next visit, since the page itself forgets it.
 */
export function HtmlPage({ url, title, onAttach, attached }: HtmlPageProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Browsers tell a sandboxed page only the system's theme. Kept from the first render: a new
  // address would load the page again and lose what was picked in it.
  const [src] = useState(() => `${url}&theme=${document.documentElement.dataset.appearance}`);
  const [context, setContext] = useState("");
  const [errors, setErrors] = useState<readonly string[]>([]);
  const takesText = Boolean(onAttach);

  const page = url.split("?")[0];
  const [earlier] = useState(() => pageTexts.earlier(page));
  const [earlierSettled, setEarlierSettled] = useState(false);
  /** The last context that the reader attached or dismissed. */
  const [settled, setSettled] = useState("");
  const unsettled = {
    earlier: earlierSettled ? "" : earlier,
    current: context === settled ? "" : context,
  };
  useEffect(() => {
    pageTexts.save(page, { earlier: unsettled.earlier, current: unsettled.current });
  }, [page, unsettled.earlier, unsettled.current]);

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
          attached={attached?.errors}
          onAttach={(text) => onAttach("errors", text)}
        />
      )}
      {onAttach && earlier && (
        <PageRow
          label="Text from your last visit"
          icon="clock"
          summary={`${lineCount(earlier)} from your last visit`}
          text={earlier}
          attached={attached?.earlier}
          onAttach={(text) => onAttach("earlier", text)}
          onSettle={() => {
            setEarlierSettled(true);
            // Now, since attaching can close the viewer before an effect runs.
            pageTexts.save(page, { ...unsettled, earlier: "" });
          }}
        />
      )}
      {onAttach && context && (
        <PageRow
          label="Text from this page"
          icon="interaction"
          summary={`${lineCount(context)} from this page`}
          text={context}
          attached={attached?.context}
          onAttach={(text) => onAttach("context", text)}
          onSettle={(text) => {
            setSettled(text);
            pageTexts.save(page, { ...unsettled, current: "" });
          }}
        />
      )}
    </>
  );
}

function lineCount(text: string): string {
  return plural(text.split("\n").length, "line", "lines");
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
  onSettle,
}: {
  label: string;
  icon: "warning" | "interaction" | "clock";
  summary: string;
  text: string;
  /** What the prompt holds now in its place. */
  attached: string | undefined;
  onAttach: (text: string) => void;
  /** Called when the reader attached or dismissed `text`. */
  onSettle?: (text: string) => void;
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
      <Button
        size="small"
        disabled={added}
        onClick={() => {
          onAttach(text);
          onSettle?.(text);
        }}
      >
        {added && <AppIcon name="check" />}
        {added ? "Added" : attached === undefined ? "Add to prompt" : "Update prompt"}
      </Button>
      <IconButton
        label="Dismiss"
        icon="close"
        size="small"
        onClick={() => {
          setDismissed(text);
          onSettle?.(text);
        }}
      />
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
