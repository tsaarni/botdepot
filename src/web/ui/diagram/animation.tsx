/** The figure that runs an animation in a sandboxed frame, with its steps and options. */
import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import { ANIMATION_FRAME_URL } from "../../../protocol/rest-api.ts";
import type { FigureAnimation } from "../../../protocol/ws-ui.ts";
import { ErrorBox } from "../../base/controls/error-box.tsx";
import { Segmented } from "../../base/controls/segmented.tsx";
import { fontSize, space, theme } from "../../base/style/theme.stylex.ts";
import { useAppearance } from "../../data/state/appearance.ts";
import {
  type AnimationOption,
  type FrameMessage,
  parseFrameMessage,
} from "./animation-messages.ts";
import { FigureFrame } from "./figure-frame.tsx";
import { StepControls } from "./step-controls.tsx";

/**
 * Least scale before the figure scrolls sideways. Lower than a diagram's, since what moves out of
 * sight is worse than small text.
 */
const minScale = 0.6;
/** How far outside the view an animation starts, so that its steps are there when it scrolls in. */
const startMargin = "300px";
/**
 * The stage, in units: its least width, its height without a diagram, the room it leaves above and
 * below one, and the bounds of its height.
 */
const stage = { width: 640, height: 320, room: 36, minHeight: 80, maxHeight: 900 };
/** The widest a small stage is drawn, in pixels: a diagram's full width. */
const fullWidth = 860;

/** The theme roles a script may paint with, by the names it uses. */
const roles = {
  text: theme.text,
  textBody: theme.textBody,
  textMuted: theme.textMuted,
  canvas: theme.canvas,
  surface: theme.surface,
  surfaceRaised: theme.surfaceRaised,
  surfaceHover: theme.surfaceHover,
  diagramShade: theme.diagramShade,
  border: theme.border,
  borderStrong: theme.borderStrong,
  borderControl: theme.borderControl,
  accent: theme.accent,
  accentSurface: theme.accentSurface,
  warning: theme.warning,
  warningSurface: theme.warningSurface,
  error: theme.error,
  errorSurface: theme.errorSurface,
  success: theme.success,
  category1: theme.category1,
  category1Surface: theme.category1Surface,
  category2: theme.category2,
  category2Surface: theme.category2Surface,
  category3: theme.category3,
  category3Surface: theme.category3Surface,
  category4: theme.category4,
  category4Surface: theme.category4Surface,
  sans: theme.sans,
  mono: theme.mono,
};

/** The roles' current values: the frame has its own document, so it cannot read them. */
function themeValues(): Record<string, string> {
  const root = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    Object.entries(roles).map(([name, variable]) => {
      const property = /var\((--[^),]+)/.exec(String(variable))?.[1] ?? "";
      return [name, root.getPropertyValue(property).trim()];
    }),
  );
}

/** The stage's size around `drawing`, with the height the tag asks for unless it would cut the drawing. */
function stageSize(drawing: SvgDiagram | undefined, asked: number) {
  const own = drawing ? drawing.height + 2 * stage.room : stage.height;
  const height = Math.max(asked > 0 ? asked : own, drawing?.height ?? 0, stage.minHeight);
  return {
    width: Math.ceil(Math.max(stage.width, drawing?.width ?? 0)),
    height: Math.ceil(Math.min(stage.maxHeight, height)),
  };
}

/** A step's text, which comes from the frame: plain text with `code`. */
function StepText({ text }: { text: string }) {
  return text.split(/`([^`]+)`/).map((part, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: The parts are positional.
    i % 2 ? <code key={i}>{part}</code> : part,
  );
}

export interface AnimationFigureProps {
  animation: FigureAnimation;
  /** The diagram the script starts from. */
  drawing?: SvgDiagram;
  /** The stage's height as the tag sets it, in units; by default it fits the diagram. */
  height?: string;
  id?: string;
  caption?: string;
  /** Its source lines in the document, such as `12-30`. */
  sourceLines?: string;
  /** The revision shown, and a later one that failed, as for a diagram. */
  revision?: number;
  failedRevision?: number;
}

export function AnimationFigure({
  animation,
  drawing,
  height,
  id,
  caption,
  sourceLines,
  revision,
  failedRevision,
}: AnimationFigureProps) {
  return (
    <FigureFrame
      id={id}
      caption={caption}
      sourceLines={sourceLines}
      revision={revision}
      failedRevision={failedRevision}
    >
      <AnimationStage
        animation={animation}
        svg={drawing?.svg}
        size={stageSize(drawing, Number(height))}
        title={caption ?? id ?? "Animation"}
      />
    </FigureFrame>
  );
}

function AnimationStage({
  animation,
  svg,
  size,
  title,
}: {
  animation: FigureAnimation;
  svg?: string;
  size: { width: number; height: number };
  title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const appearance = useAppearance();
  const [near, setNear] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [options, setOptions] = useState<AnimationOption[]>([]);
  const [at, setAt] = useState(0);
  const [error, setError] = useState<{ message: string; line?: number }>();
  const { script, icons } = animation;
  const { width, height } = size;
  // As text, so that equal icons from a reconnect or a failed revision do not start it again.
  const iconsText = JSON.stringify(icons);

  // The frame's origin is opaque, so there is no origin to name as the target.
  const post = useCallback(
    (message: object) => frame.current?.contentWindow?.postMessage(message, "*"),
    [],
  );

  // A long chat can hold many animations, and each loads GSAP. `loading="lazy"` starts them
  // thousands of pixels away.
  useEffect(() => {
    if (!frame.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      // Newer than the DOM types; a browser without it starts the animation once it is in view.
      { scrollMargin: startMargin } as IntersectionObserverInit,
    );
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const receive = (message: FrameMessage) => {
      if (message.type === "hello") setLoaded(true);
      else if (message.type === "at") setAt(message.step);
      else if (message.type === "error") setError(message);
      else {
        setError(undefined);
        setSteps(message.steps);
        setOptions(message.options);
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseFrameMessage(event.data);
      if (message) receive(message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: The theme's values change with the appearance, and `iconsText` stands for `icons`.
  useEffect(() => {
    if (!loaded) return;
    post({ type: "scene", script, icons, svg, size: { width, height }, theme: themeValues() });
  }, [loaded, script, iconsText, svg, width, height, appearance, post]);

  const items = useMemo(
    () => steps.map((text) => ({ focus: [], content: <StepText text={text} /> })),
    [steps],
  );

  return (
    <>
      {options.length > 0 && (
        <div {...stylex.props(styles.options)}>
          {options.map((option) => (
            <div key={option.name} {...stylex.props(styles.option)}>
              <span aria-hidden="true">{option.name}</span>
              <Segmented
                label={option.name}
                value={option.value}
                choices={option.values.map((value) => ({ value, name: value }))}
                onPick={(value) => post({ type: "option", name: option.name, value })}
              />
            </div>
          ))}
        </div>
      )}
      <iframe
        ref={frame}
        title={title}
        src={near ? ANIMATION_FRAME_URL : undefined}
        // Never add `allow-same-origin`: with `allow-scripts` the script could act as the user.
        sandbox="allow-scripts"
        {...stylex.props(
          styles.stage,
          styles.size(
            Math.max(width, fullWidth),
            `${width} / ${height}`,
            Math.round(width * minScale),
          ),
        )}
      />
      {error && (
        <ErrorBox>
          The animation stopped{error.line ? ` on line ${error.line} of its script` : ""}:{" "}
          {error.message}
        </ErrorBox>
      )}
      {items.length > 0 && (
        <StepControls
          steps={items}
          active={at === 0 ? undefined : at - 1}
          go={(step) => post({ type: "go", step: step === undefined ? 0 : step + 1 })}
          resetLabel="Start over"
        />
      )}
    </>
  );
}

const styles = stylex.create({
  stage: {
    display: "block",
    width: "100%",
    marginInline: "auto",
    borderWidth: 0,
    colorScheme: "normal",
  },
  size: (maxWidth: number, aspectRatio: string, minWidth: number) => ({
    maxWidth: `${maxWidth}px`,
    minWidth: `${minWidth}px`,
    aspectRatio,
  }),
  options: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: space.lg,
    rowGap: space.sm,
    marginBottom: space.md,
  },
  option: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    fontSize: fontSize.sm,
    color: theme.textMuted,
  },
});
