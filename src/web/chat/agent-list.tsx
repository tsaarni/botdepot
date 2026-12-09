/**
 * `AgentList`, the settings page's agents: one compact row each, in start-page order. A row's grip
 * reorders it by dragging or with ↑/↓, and Edit opens its fields under it, one agent at a time.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { BuiltinAgentInfo } from "../../protocol/rest-api.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { TextInput } from "../controls/text-input.tsx";
import { type AgentDraft, joinArgs, joinEnv } from "../settings-draft.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { AgentLogo } from "./agent-logo.tsx";

export interface AgentListProps {
  agents: AgentDraft[];
  builtins: BuiltinAgentInfo[];
  /** The key of the agent whose fields are open, if any. */
  editing: string | null;
  onEdit: (key: string | null) => void;
  onChange: (key: string, patch: Partial<AgentDraft>) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (key: string) => void;
  onAdd: (id: string) => void;
}

export function AgentList({
  agents,
  builtins,
  editing,
  onEdit,
  onChange,
  onMove,
  onRemove,
  onAdd,
}: AgentListProps) {
  const rows = useRef(new Map<string, HTMLLIElement>());
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const [dragging, setDragging] = useState<string | null>(null);
  const hintId = useId();
  const missing = builtins.filter((b) => !agents.some((a) => a.id.trim() === b.id));

  const dragTo = (key: string, clientY: number) => {
    const from = agents.findIndex((a) => a.key === key);
    let to = 0;
    for (const agent of agents) {
      if (agent.key === key) continue;
      const rect = rows.current.get(agent.key)?.getBoundingClientRect();
      if (rect && clientY > rect.top + rect.height / 2) to += 1;
    }
    if (from >= 0 && to !== from) onMove(from, to);
  };
  const dragToRef = useRef(dragTo);
  useLayoutEffect(() => {
    dragToRef.current = dragTo;
  });

  // Follow the pointer on the window: moving the dragged row in the DOM drops pointer capture.
  useEffect(() => {
    if (!dragging) return;
    const move = (e: globalThis.PointerEvent) => dragToRef.current(dragging, e.clientY);
    const end = () => setDragging(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [dragging]);

  const moveByKey = (e: KeyboardEvent<HTMLButtonElement>, key: string, index: number) => {
    const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    onMove(index, index + step);
    // Moving the row in the DOM can drop focus; put it back on the same grip.
    requestAnimationFrame(() => grips.current.get(key)?.focus());
  };

  return (
    <>
      <p id={hintId} hidden>
        Drag, or press up or down arrow, to change the order.
      </p>
      {agents.length === 0 ? (
        <p {...stylex.props(styles.empty)}>No agents. Add one below.</p>
      ) : (
        <ul {...styled("agent-list", styles.list)}>
          {agents.map((agent, index) => {
            const builtin = builtins.find((b) => b.id === agent.id.trim());
            const title = agentTitle(agent, builtin);
            const open = editing === agent.key;
            return (
              <li
                key={agent.key}
                ref={(el) => {
                  if (el) rows.current.set(agent.key, el);
                  else rows.current.delete(agent.key);
                }}
                {...stylex.props(styles.item, dragging === agent.key && styles.itemDragging)}
              >
                <div {...stylex.props(styles.row)}>
                  {agents.length > 1 && (
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) grips.current.set(agent.key, el);
                        else grips.current.delete(agent.key);
                      }}
                      aria-label={`Reorder ${title}`}
                      aria-describedby={hintId}
                      title="Drag to reorder"
                      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
                        if (e.button !== 0) return;
                        // Keep the drag from selecting text.
                        e.preventDefault();
                        setDragging(agent.key);
                      }}
                      onKeyDown={(e) => moveByKey(e, agent.key, index)}
                      {...stylex.props(
                        styles.grip,
                        focus.ring,
                        dragging === agent.key && styles.gripDragging,
                      )}
                    >
                      <AppIcon name="grip" />
                    </button>
                  )}
                  <div {...stylex.props(styles.summary)}>
                    <span {...stylex.props(styles.titleLine)}>
                      <span {...stylex.props(styles.title)}>{title}</span>
                      {builtin && <span {...stylex.props(styles.badge)}>built in</span>}
                    </span>
                    <span {...stylex.props(styles.command)}>
                      {commandLine(agent, builtin) || "No command"}
                    </span>
                  </div>
                  <IconAction
                    icon={open ? "up" : "edit"}
                    label={open ? `Close ${title}` : `Edit ${title}`}
                    expanded={open}
                    onClick={() => onEdit(open ? null : agent.key)}
                  />
                  <IconAction
                    icon="trash"
                    label={`Remove ${title}`}
                    tone="danger"
                    onClick={() => onRemove(agent.key)}
                  />
                </div>
                {open && (
                  <AgentEditor
                    agent={agent}
                    builtin={builtin}
                    title={title}
                    onChange={(patch) => onChange(agent.key, patch)}
                    onClose={() => onEdit(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div {...stylex.props(styles.add)}>
        {missing.map((b) => (
          <Button key={b.id} size="small" onClick={() => onAdd(b.id)}>
            <AgentLogo agent={b.name} />
            {b.name}
          </Button>
        ))}
        <Button size="small" onClick={() => onAdd("")}>
          <AppIcon name="add" />
          Other agent
        </Button>
      </div>
    </>
  );
}

function agentTitle(agent: AgentDraft, builtin: BuiltinAgentInfo | undefined): string {
  return agent.name.trim() || builtin?.name || agent.id.trim() || "New agent";
}

/** The environment and command the agent runs, falling back to the built-in values. */
function commandLine(agent: AgentDraft, builtin: BuiltinAgentInfo | undefined): string {
  const env = (agent.env.trim() || (builtin ? joinEnv(builtin.env) : "")).split("\n").join(" ");
  const command = agent.command.trim() || builtin?.command || "";
  const args = agent.args.trim() || (builtin ? joinArgs(builtin.args) : "");
  return [env, command, args].filter(Boolean).join(" ");
}

interface AgentEditorProps {
  agent: AgentDraft;
  builtin?: BuiltinAgentInfo;
  title: string;
  onChange: (patch: Partial<AgentDraft>) => void;
  onClose: () => void;
}

/** One agent's fields. For a built-in id, empty fields show the built-in values they fall back to. */
function AgentEditor({ agent, builtin, title, onChange, onClose }: AgentEditorProps) {
  const required = builtin ? undefined : "Required";
  const editorRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    editorRef.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, []);

  return (
    <fieldset
      ref={editorRef}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      {...styled("agent-editor", styles.editor)}
    >
      <legend {...stylex.props(styles.srOnly)}>{title}</legend>
      <div {...stylex.props(styles.pair)}>
        <LabeledInput
          label="Id"
          value={agent.id}
          placeholder="claude, kiro, agy, pi, copilot, or your own"
          mono
          onChange={(id) => onChange({ id })}
        />
        <LabeledInput
          label="Name"
          value={agent.name}
          placeholder={builtin?.name ?? required}
          onChange={(name) => onChange({ name })}
        />
      </div>
      <LabeledInput
        label="Command"
        value={agent.command}
        placeholder={builtin?.command ?? required}
        mono
        onChange={(command) => onChange({ command })}
      />
      <LabeledInput
        label="Arguments"
        value={agent.args}
        placeholder={builtin ? joinArgs(builtin.args) : undefined}
        mono
        onChange={(args) => onChange({ args })}
      />
      <LabeledInput
        label="Environment"
        value={agent.env}
        placeholder={(builtin && joinEnv(builtin.env)) || "NAME=value, one per line"}
        mono
        multiline
        onChange={(env) => onChange({ env })}
      />
    </fieldset>
  );
}

function LabeledInput({
  label,
  ...input
}: {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div {...stylex.props(styles.field)}>
      <label htmlFor={id} {...stylex.props(styles.fieldLabel)}>
        {label}
      </label>
      <TextInput id={id} {...input} />
    </div>
  );
}

const styles = stylex.create({
  list: {
    margin: 0,
    paddingInline: 0,
    listStyle: "none",
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  item: {
    borderTopWidth: { default: 1, ":first-child": 0 },
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  itemDragging: {
    backgroundColor: theme.surfaceHover,
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInlineStart: space.sm,
    paddingInlineEnd: space.md,
  },
  grip: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: 24,
    height: 32,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "grab",
    touchAction: "none",
  },
  gripDragging: {
    cursor: "grabbing",
    color: theme.text,
  },
  summary: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    flex: 1,
    minWidth: 0,
    paddingInlineStart: space.xs,
  },
  titleLine: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
  },
  title: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
  },
  badge: {
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  command: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  editor: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    minWidth: 0,
    marginBlock: 0,
    marginInline: 0,
    paddingTop: space.xs,
    paddingBottom: space.lg,
    paddingInline: space.lg,
    borderWidth: 0,
  },
  pair: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))",
    gap: space.md,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
  },
  fieldLabel: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  empty: {
    margin: 0,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    paddingBlock: space.md,
    paddingInline: space.lg,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  add: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
});
