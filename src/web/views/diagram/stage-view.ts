/**
 * The stage of an animation in the page. The server drew it with everything that any step shows
 * (`src/server/documents/animation-stage.ts`), so this only sets attributes and the text of labels,
 * and never makes an element or reads markup.
 */
import type { Item, Recording } from "../../../figure/recording.ts";
import {
  type GroupLook,
  type LabelLook,
  lineShift,
  StagePicture,
} from "../../../figure/stage-picture.ts";

/** What the classes of a group say about its look, besides what it is. */
const LOOK = /^(tone-.*|heavy|dim|relabeled|flow|back|spin|blink)$/;

/** The elements of one thing on the stage. */
interface Group {
  element: Element;
  id: string;
  /** Absent for a part of the diagram. */
  item?: Item;
  classes: string;
  line: Element | null;
  /** The dots that flow along a line. */
  stream: Element | null;
  head: Element | null;
  stop: Element | null;
  /** The heads of an edge of the diagram, and what its label is made of. */
  marks: Element[];
  words: Element[];
  /** A shape that can be drawn in part. */
  shape: Element | null;
  /** Of labels that a script gives or changes. */
  texts: { element: Element; index: number; size: string }[];
}

/** Sets an attribute, or takes it away when `value` is empty. Leaves an equal one alone. */
function set(element: Element | null, name: string, value: string | number): void {
  if (!element) return;
  const text = String(value);
  if (!text) element.removeAttribute(name);
  else if (element.getAttribute(name) !== text) element.setAttribute(name, text);
}

/** The value of an opacity attribute: absent for what is fully there. */
const opacity = (value: number) => (value === 1 ? "" : value);

export class StageView {
  private readonly recording: Recording;
  private readonly groups: Group[];
  private readonly svg: Element | null;

  /** Takes over the stage of `recording` in `root`. */
  constructor(root: ParentNode, recording: Recording) {
    this.recording = recording;
    this.svg = root.querySelector("svg");
    this.groups = [...root.querySelectorAll("[data-item],[data-id]")].map((element) => {
      const key = element.getAttribute("data-item");
      const slash = key?.indexOf("/") ?? 0;
      const id = key?.slice(slash + 1) ?? element.getAttribute("data-id") ?? "";
      const step = key && recording.steps[key.slice(0, slash)];
      const child = (part: string) => element.querySelector(`:scope>${part}`);
      const isEdge = !key && Object.hasOwn(recording.edges, id);
      const parts = isEdge ? [...element.children] : [];
      return {
        element,
        id,
        ...(step && { item: step.items.find((item) => item.id === id) }),
        classes: [...element.classList].filter((name) => !LOOK.test(name)).join(" "),
        line: child(".line"),
        stream: child(".stream"),
        head: child(".head"),
        stop: child(".open"),
        marks: parts.filter((part) => part.matches(".head,.open")),
        words: parts.filter((part) => !part.matches(".line,.stream,.head,.open")),
        shape: child("[pathLength]"),
        texts: [...element.querySelectorAll(":scope>[data-line]")].map((text) => ({
          element: text,
          index: Number(text.getAttribute("data-line")),
          size: text.getAttribute("data-size") ?? text.getAttribute("font-size") ?? "",
        })),
      };
    });
  }

  /** Makes the stage look as at one moment, which comes from `stageAt` or `stateAfter`. */
  show(moment: ConstructorParameters<typeof StagePicture>[1]): void {
    const picture = new StagePicture(this.recording, moment);
    set(this.svg, "viewBox", picture.view());
    for (const group of this.groups) {
      const { id, item } = group;
      const look = item ? picture.item(item) : picture.part(id);
      this.showGroup(group, look);
      if (!look.opacity) continue;
      const label = group.texts.length ? picture.label(id, item) : undefined;
      if (item?.kind === "line") {
        const drawing = picture.line(item);
        this.showWay(group, drawing.d);
        set(group.head, "points", drawing.head);
        set(group.stop, "d", drawing.cross);
        for (const { element } of group.texts) set(element, "x", drawing.label.x);
        if (label) this.showLabel(group, label, drawing.label.y);
      } else if (item) {
        if (group.shape) this.showShare(group.shape, picture.share(id));
        // Only the lines of a box or note move, when their number changes.
        if (label) this.showLabel(group, label, /box|note/.test(item.kind) ? 0 : undefined);
      } else {
        const edge = picture.edge(id);
        if (edge) {
          this.showWay(group, edge.d);
          for (const [i, mark] of group.marks.entries()) set(mark, "points", edge.marks[i] ?? "");
          for (const word of group.words) set(word, "transform", edge.labelMove);
        }
        // A part of the diagram has a new label only after a step gives it one.
        const lines = label ? [label.lines.join(" ")] : [];
        this.showLabel(group, { opacity: 1, ...label, lines });
      }
    }
  }

  private showWay({ line, stream }: Group, d: string): void {
    set(line, "d", d);
    set(stream, "d", d);
  }

  private showGroup({ element, classes }: Group, look: GroupLook): void {
    set(element, "class", `${classes} ${look.classes}`.trim());
    set(element, "transform", look.transform);
    set(element, "visibility", look.opacity ? "" : "hidden");
    set(element, "opacity", look.opacity ? opacity(look.opacity) : "");
  }

  /** Without `middle`, the lines stay where they were drawn. */
  private showLabel({ texts }: Group, label: LabelLook, middle?: number): void {
    const { lines, size } = label;
    for (const { element, index, size: own } of texts) {
      const text = lines[index] ?? "";
      if (element.textContent !== text) element.textContent = text;
      set(element, "font-size", size ?? own);
      set(element, "opacity", opacity(label.opacity));
      if (middle !== undefined && text)
        set(element, "y", Math.round((middle + lineShift(index, lines.length)) * 100) / 100);
    }
  }

  /** The dash starts a little before the shape, so its round end does not show as a dot. */
  private showShare(shape: Element, share: number): void {
    const isWhole = share >= 1;
    set(shape, "stroke-dasharray", isWhole ? "" : 1.1);
    set(shape, "stroke-dashoffset", isWhole ? "" : 1.1 * (1 - share) + 0.02);
    set(shape, "fill-opacity", isWhole ? "" : Math.max(0, share * 2 - 1));
  }
}
