/** An HTML page in a sandboxed frame, and below it the answer a submitted page gives. */

import * as stylex from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../base/controls/button.tsx";
import { styled } from "../../base/style/styled.ts";
import { fontSize, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { pageAnswer } from "./page-answer.ts";

interface HtmlPageProps {
  /** The page's address, which has a query. */
  url: string;
  title: string;
  /** Attach the page's answer to the prompt; without it, what the page posts is ignored. */
  onAnswer?: (text: string) => void;
}

/**
 * The page at `url`. Its scripts can post an answer at any time, also without a click, so the
 * answer only shows below the page, and the reader attaches it with BotDepot's own button.
 */
export function HtmlPage({ url, title, onAnswer }: HtmlPageProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Browsers tell a sandboxed page only the system's theme. Kept from the first render: a new
  // address would load the page again and lose what was picked in it.
  const [src] = useState(() => `${url}&theme=${document.documentElement.dataset.appearance}`);
  const [answer, setAnswer] = useState("");
  const answers = Boolean(onAnswer);

  // A layout effect listens before the page can run.
  useLayoutEffect(() => {
    if (!answers) return;
    const onMessage = (ev: MessageEvent) => {
      // The sandbox gives every page the origin "null", so only the window tells who posted.
      const page = frameRef.current?.contentWindow;
      if (!page || ev.source !== page) return;
      const text = pageAnswer(ev.data);
      if (text !== undefined) setAnswer(text);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [answers]);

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
      {onAnswer && answer && (
        <section aria-label="Answer from the page" {...styled("page-answer", styles.answer)}>
          <div {...stylex.props(styles.head)}>
            <span {...stylex.props(styles.label)}>Answer from the page</span>
            <Button size="small" onClick={() => onAnswer(answer)}>
              Add to prompt
            </Button>
          </div>
          <div {...stylex.props(styles.text)}>{answer}</div>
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
  answer: {
    flexShrink: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    backgroundColor: theme.surface,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  head: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  label: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  text: {
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
    color: theme.text,
    fontSize: fontSize.sm,
  },
});
