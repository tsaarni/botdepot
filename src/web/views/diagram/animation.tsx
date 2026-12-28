/** The figure that plays an animation: its stage, its options, and its steps. */
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type Change,
  type Playable,
  type RecordedRun,
  type RecordedStep,
  type Recording,
  runWith,
} from "../../../figure/recording.ts";
import type { MarkdownNode } from "../../../protocol/ws-ui.ts";
import type { PageBehavior } from "../../../shared/document-page.ts";
import { ScriptOnly, StaticPageContext } from "../../base/static-page.tsx";
import { focus } from "../../base/style/focus.ts";
import { fontSize, space, theme } from "../../base/style/theme.stylex.ts";
import { SegmentedControl } from "../../ui/segmented-control.tsx";
import { diagramColors } from "./diagram-colors.ts";
import { FigureFrame } from "./figure-frame.tsx";
import { createPlayer, type Player } from "./player.ts";
import { StepControls } from "./step-controls.tsx";
import { stepByDrawingKey } from "./stepping.ts";

/**
 * Least scale before the figure scrolls sideways. Lower than a diagram's, since what moves out of
 * sight is worse than small text.
 */
const minScale = 0.6;
/** What the button that leaves the steps is called. */
const START_OVER = "Start over";

/** Tones, outlines, and the labels of a diagram change at once in the drawing, and fade here. */
const stageCss = [
  ":host{display:block}",
  // The diagram is an SVG inside that of the stage.
  ":host>svg{display:block;width:100%;height:auto}",
  ":is([data-item],[data-id])>:not([data-line]){transition:stroke .35s,fill .35s,stroke-width .35s,opacity .35s}",
  // Only the old label: one on the new label would show it at first, while it fades to its start.
  ".relabeled>:not([data-line]){transition-duration:.15s}",
  "@media (prefers-reduced-motion:reduce){:is([data-item],[data-id])>:not([data-line]){transition:none}}",
].join("");

const shadowHtml = (stage: string) => `<style>${stageCss}</style>${stage}`;

export interface AnimationFigureProps {
  playable: Playable;
  /** Renders the text of a step, or gives it back as written. */
  renderText: (tree: MarkdownNode, text: string) => ReactNode;
  id?: string;
  caption?: string;
  /** Its source lines in the document, such as `12-30`. */
  sourceLines?: string;
  /** The revision shown, and a later one that failed, as for a diagram. */
  revision?: number;
  failedRevision?: number;
}

export function AnimationFigure({ playable, renderText, ...figure }: AnimationFigureProps) {
  const isStatic = useContext(StaticPageContext);
  // As text, so that an equal one from a reconnect or a failed revision does not start it again.
  const source = useMemo(() => JSON.stringify(playable), [playable]);
  const same = useMemo(() => JSON.parse(source) as Playable, [source]);
  const stage = { playable: same, renderText, title: figure.caption ?? figure.id ?? "Animation" };
  return (
    <FigureFrame {...figure}>
      {isStatic ? <StaticAnimation {...stage} /> : <PlayedAnimation key={source} {...stage} />}
    </FigureFrame>
  );
}

interface StageProps {
  playable: Playable;
  renderText: AnimationFigureProps["renderText"];
  title: string;
}

/** The steps of `run`, with their texts rendered. */
function stepItems({ playable, renderText }: StageProps, run: RecordedRun) {
  const { recording, texts } = playable;
  return run.steps.map((key) => ({
    focus: [],
    content: renderText(texts[key] as MarkdownNode, recording.steps[key]?.text ?? ""),
  }));
}

function PlayedAnimation(props: StageProps) {
  const { playable, title } = props;
  const { recording, stage } = playable;
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [chosen, setChosen] = useState<ReadonlyMap<string, string>>(new Map());
  /** The number of steps that have played. */
  const [count, setCount] = useState(0);
  const run = runWith(recording, chosen) ?? (recording.runs[0] as RecordedRun);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    root.innerHTML = shadowHtml(stage);
    const own = createPlayer(el, root, recording);
    player.current = own;
    return own.stop;
  }, [stage, recording]);

  const go = (step: number | undefined) => {
    const next = step === undefined ? 0 : step + 1;
    setCount(next);
    player.current?.go(run, next);
  };
  const choose = (name: string, value: string) => {
    const next = new Map(chosen).set(name, value);
    setChosen(next);
    setCount(0);
    const nextRun = runWith(recording, next);
    if (nextRun) player.current?.go(nextRun, 0);
  };
  const active = count === 0 ? undefined : count - 1;
  const walk = { active, count: run.steps.length, go };
  return (
    <>
      <Options recording={recording} run={run} choose={choose} />
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset groups form fields. */}
      <div
        ref={host}
        role="group"
        aria-label={title}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: The arrow keys step here, as in a diagram.
        tabIndex={0}
        onKeyDown={(event: KeyboardEvent) => stepByDrawingKey(event, walk)}
        {...stageStyle(recording)}
      />
      {run.steps.length > 0 && (
        <StepControls
          key={recording.runs.indexOf(run)}
          steps={stepItems(props, run)}
          active={active}
          go={go}
          resetLabel={START_OVER}
        />
      )}
    </>
  );
}

const nothing = () => {};

/**
 * The first picture and every step's text, as a page without scripts shows them, and what its
 * script, `document-page/behaviors/animation.ts`, needs. The steps of runs other than the first are
 * hidden until the script shows them.
 */
function StaticAnimation(props: StageProps) {
  const { playable, title } = props;
  const { recording, stage } = playable;
  const json = JSON.stringify(recording).replaceAll("<", "\\u003c");
  const drawing = stage.replace(/<\/svg>$/, (end) => stageSample(recording) + end);
  return (
    <>
      <ScriptOnly>
        <Options recording={recording} run={recording.runs[0] as RecordedRun} choose={nothing} />
      </ScriptOnly>
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset groups form fields. */}
      <div
        role="group"
        aria-label={title}
        data-behavior={"animation" satisfies PageBehavior}
        {...stageStyle(recording)}
      >
        <template
          shadowrootmode="open"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: The SVG our server drew.
          dangerouslySetInnerHTML={{
            __html: `${shadowHtml(drawing)}<script type="application/json">${json}</script>`,
          }}
        />
      </div>
      {recording.runs.map((run, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Runs are positional.
        <div key={i} data-run={i} hidden={i > 0}>
          {run.steps.length > 0 && (
            <StepControls
              steps={stepItems(props, run)}
              active={undefined}
              go={nothing}
              resetLabel={START_OVER}
            />
          )}
        </div>
      ))}
    </>
  );
}

/**
 * Every class and label character that only a step brings, inside `<defs>`, so that an exported
 * page keeps the styles and font characters it needs.
 */
function stageSample({ steps }: Recording): string {
  const classes = new Set<string>();
  const characters = new Set<string>();
  const read = (change: Change) => {
    if ("tone" in change) classes.add(`tone-${change.tone}`);
    if ("motion" in change) classes.add(change.motion);
    if ("dim" in change) classes.add("heavy").add("dim");
    if (!("label" in change)) return;
    classes.add("relabeled");
    for (const character of change.label) characters.add(character);
  };
  for (const { changes } of Object.values(steps) as RecordedStep[]) changes.forEach(read);
  const text = [...characters]
    .join("")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const labels = [
    ["sans", 400],
    ["sans", 600],
    ["mono", 600],
  ].map(([family, weight]) => `<text class="${family}" font-weight="${weight}">${text}</text>`);
  return `<defs><g class="${[...classes].join(" ")}">${text ? labels.join("") : ""}</g></defs>`;
}

/** The choices that `run` meets; those of other runs are hidden. */
function Options({
  recording,
  run,
  choose,
}: {
  recording: Recording;
  run: RecordedRun;
  choose: (name: string, value: string) => void;
}) {
  if (!recording.options.length) return null;
  const values = new Map(run.choices);
  return (
    <div data-options="" {...stylex.props(styles.options)}>
      {recording.options.map(({ name, values: all }) => (
        <div
          key={name}
          data-option={name}
          hidden={!values.has(name)}
          {...stylex.props(styles.option)}
        >
          <span aria-hidden="true">{name}</span>
          <SegmentedControl
            label={name}
            value={values.get(name) ?? (all[0] as string)}
            options={all.map((value) => ({ value, label: value }))}
            onChange={(value) => choose(name, value)}
          />
        </div>
      ))}
    </div>
  );
}

/** Never wider than its own width, so its text is as large as that of a diagram. */
const stageStyle = ({ width }: Recording) =>
  stylex.props(
    diagramColors,
    styles.stage,
    styles.size(width, Math.round(width * minScale)),
    focus.ring,
  );

const styles = stylex.create({
  stage: { marginInline: "auto" },
  size: (maxWidth: number, minWidth: number) => ({
    maxWidth: `${maxWidth}px`,
    minWidth: `${minWidth}px`,
  }),
  options: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: space.lg,
    rowGap: space.sm,
    marginBottom: space.md,
  },
  option: {
    display: { default: "flex", ":is([hidden])": "none" },
    alignItems: "center",
    gap: space.sm,
    fontSize: fontSize.sm,
    color: theme.textMuted,
  },
});
