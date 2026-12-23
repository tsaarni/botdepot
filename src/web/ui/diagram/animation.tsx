/** The figure that runs an animation in a sandboxed frame, with its steps and options. */
import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ANIMATION_FRAME_URL } from "../../../protocol/rest-api.ts";
import type { AnimationScene } from "../../../protocol/ws-ui.ts";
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
/** The most units a tag's `height` can give the stage. */
const maxHeight = 900;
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

/** A step's text, which comes from the frame: plain text with `code`. */
function StepText({ text }: { text: string }) {
  return text.split(/`([^`]+)`/).map((part, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: The parts are positional.
    i % 2 ? <code key={i}>{part}</code> : part,
  );
}

export interface AnimationFigureProps {
  scene: AnimationScene;
  /** The diagram the script starts from. */
  svg?: string;
  /** The stage's height as the tag sets it, in units; by default the scene's. */
  height?: string;
  id?: string;
  caption?: string;
  /** Its source lines in the document, such as `12-30`. */
  sourceLines?: string;
}

export function AnimationFigure({
  scene,
  svg,
  height,
  id,
  caption,
  sourceLines,
}: AnimationFigureProps) {
  const asked = Number(height);
  const tall = asked > 0 ? Math.max(asked, scene.minHeight) : scene.height;
  return (
    <FigureFrame id={id} caption={caption} sourceLines={sourceLines}>
      <AnimationStage
        scene={scene}
        svg={svg}
        height={Math.ceil(Math.min(maxHeight, tall))}
        title={caption ?? id ?? "Animation"}
      />
    </FigureFrame>
  );
}

function AnimationStage({
  scene,
  svg,
  height,
  title,
}: {
  scene: AnimationScene;
  svg?: string;
  height: number;
  title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const appearance = useAppearance();
  const [loaded, setLoaded] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [options, setOptions] = useState<AnimationOption[]>([]);
  const [at, setAt] = useState(0);
  const [error, setError] = useState<{ message: string; line?: number }>();
  const { script, icons, width } = scene;

  // The frame's origin is opaque, so there is no origin to name as the target.
  const post = useCallback(
    (message: object) => frame.current?.contentWindow?.postMessage(message, "*"),
    [],
  );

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: The theme's values change with the appearance.
  useEffect(() => {
    if (!loaded) return;
    post({ type: "scene", script, icons, svg, size: { width, height }, theme: themeValues() });
  }, [loaded, script, icons, svg, width, height, appearance, post]);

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
        src={ANIMATION_FRAME_URL}
        // Never add `allow-same-origin`: with `allow-scripts` the script could act as the user.
        sandbox="allow-scripts"
        loading="lazy"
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
