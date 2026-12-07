/**
 * The Dock card that asks the user to answer an agent's question (ACP elicitation): numbered rows
 * for a single choice, compact label and control rows for a form, or a link to open.
 */
import * as stylex from "@stylexjs/stylex";
import { type FormEvent, memo, type ReactNode, useId, useRef, useState } from "react";
import type {
  ElicitationPropertySchema,
  ElicitationRequest,
  ElicitationResponse,
} from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Checkbox } from "../controls/checkbox.tsx";
import { KeyHints } from "../controls/key-hints.tsx";
import { Keycap } from "../controls/keycap.tsx";
import { Segmented } from "../controls/segmented.tsx";
import { Toggle } from "../controls/toggle.tsx";
import {
  type FormFieldValue,
  initialFormValues,
  isSafeUrl,
  multiSelectOptions,
  type SelectChoice,
  singleChoice,
  singleSelectOptions,
  stringInputType,
  validateAndBuildContent,
} from "../elicitation-form.ts";
import { focus } from "../style/focus.ts";
import {
  duration,
  fontSize,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { useRequestKeys } from "../use-request-keys.ts";
import { DockCard } from "./dock-card.tsx";

export interface ElicitationCardProps {
  request: ElicitationRequest;
  agentName?: string;
  /** The pager shown when more requests wait. */
  pager?: ReactNode;
  onRespond: (requestId: string, response: ElicitationResponse) => void;
}

type Respond = (response: ElicitationResponse) => void;

/** A choice that fits a segmented control in a form row. */
const SEGMENT_LABEL_MAX = 16;

/** One question: a single choice, a form, or a URL to open. Escape and Skip cancel. */
export const ElicitationCard = memo(function ElicitationCard({
  request,
  agentName,
  pager,
  onRespond,
}: ElicitationCardProps) {
  const respond: Respond = (response) => onRespond(request.requestId, response);
  const context = `${agentName ?? "The agent"} asks`;
  if (request.mode === "url") {
    return <UrlQuestion request={request} context={context} pager={pager} respond={respond} />;
  }
  const title = request.message || request.schema.title || "Input requested";
  const choice = singleChoice(request.schema);
  if (choice) {
    return (
      <ChoiceQuestion
        title={title}
        context={context}
        pager={pager}
        fieldKey={choice.key}
        choices={choice.choices}
        initial={choice.initial}
        respond={respond}
      />
    );
  }
  return (
    <FormQuestion
      request={request}
      title={title}
      context={context}
      pager={pager}
      respond={respond}
    />
  );
});

interface QuestionShell {
  context: string;
  pager?: ReactNode;
  respond: Respond;
}

function SkipButton({ respond }: { respond: Respond }) {
  return (
    <Button size="small" variant="ghost" onClick={() => respond({ action: "cancel" })}>
      Skip
    </Button>
  );
}

function DeclineButton({ respond }: { respond: Respond }) {
  return (
    <Button size="small" variant="ghost" onClick={() => respond({ action: "decline" })}>
      Decline
    </Button>
  );
}

/** Numbered rows answered by a click, a number key, or Enter on the highlighted row. */
function ChoiceQuestion({
  title,
  context,
  pager,
  fieldKey,
  choices,
  initial,
  respond,
}: QuestionShell & {
  title: string;
  fieldKey: string;
  choices: SelectChoice[];
  initial: string;
}) {
  const [highlight, setHighlight] = useState(() =>
    Math.max(
      0,
      choices.findIndex((c) => c.value === initial),
    ),
  );
  const listRef = useRef<HTMLDivElement>(null);

  function pick(index: number) {
    const c = choices[index];
    if (c) respond({ action: "accept", content: { [fieldKey]: c.value } });
  }

  function move(delta: 1 | -1) {
    const next = (highlight + delta + choices.length) % choices.length;
    setHighlight(next);
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]');
    const row = rows?.[next];
    if (!row) return;
    // Move focus with the highlight only when it is already in the list.
    if (listRef.current?.contains(document.activeElement)) row.focus();
    else row.scrollIntoView({ block: "nearest" });
  }

  useRequestKeys("choice", (action) => {
    if (action.type === "accept") pick(highlight);
    else if (action.type === "pick") pick(action.index);
    else if (action.type === "move") move(action.delta);
    else if (action.type === "dismiss") respond({ action: "cancel" });
  });

  return (
    <DockCard
      name="elicitation-card"
      uiSpot="request-card"
      request
      tone="accent"
      icon="input"
      title={title}
      context={context}
      aside={pager}
      actions={
        <>
          <span {...stylex.props(styles.spacer)} />
          <KeyHints
            hints={[
              ["↑↓", "move"],
              ["Enter", "answer"],
              ["Esc", "skip"],
            ]}
          />
          <DeclineButton respond={respond} />
          <SkipButton respond={respond} />
        </>
      }
    >
      <div ref={listRef} role="radiogroup" aria-label={title} {...stylex.props(styles.choices)}>
        {choices.map((c, i) => (
          // biome-ignore lint/a11y/useSemanticElements: a row that answers on click, with a roving tabindex.
          <div
            key={c.value}
            role="radio"
            aria-checked={i === highlight}
            tabIndex={i === highlight ? 0 : -1}
            onClick={() => pick(i)}
            onKeyDown={(e) => {
              if (e.key === " ") {
                e.preventDefault();
                pick(i);
              }
            }}
            onFocus={() => setHighlight(i)}
            {...stylex.props(styles.choice, i === highlight && styles.choiceOn, focus.ring)}
          >
            <span {...stylex.props(styles.choiceKey, i === highlight && styles.choiceKeyOn)}>
              {i < 9 ? <Keycap>{String(i + 1)}</Keycap> : null}
            </span>
            <span {...stylex.props(styles.choiceLabel)}>{c.label}</span>
            {c.description && <span {...stylex.props(styles.choiceDesc)}>{c.description}</span>}
            {i === highlight && (
              <span aria-hidden="true" {...stylex.props(styles.choiceGo)}>
                <AppIcon name="next" />
              </span>
            )}
          </div>
        ))}
      </div>
    </DockCard>
  );
}

function UrlQuestion({
  request,
  context,
  pager,
  respond,
}: QuestionShell & { request: Extract<ElicitationRequest, { mode: "url" }> }) {
  const safe = isSafeUrl(request.url);
  useRequestKeys("url", (action) => {
    if (action.type === "dismiss") respond({ action: "cancel" });
  });
  return (
    <DockCard
      name="elicitation-card"
      uiSpot="request-card"
      request
      tone="accent"
      icon="external"
      title={request.message || "Open a link to continue"}
      context={context}
      aside={pager}
      actions={
        <>
          <Button size="small" variant="primary" onClick={() => respond({ action: "accept" })}>
            Continue
          </Button>
          <DeclineButton respond={respond} />
          <span {...stylex.props(styles.spacer)} />
          <KeyHints hints={[["Esc", "skip"]]} />
          <SkipButton respond={respond} />
        </>
      }
    >
      {safe ? (
        <a
          href={request.url}
          target="_blank"
          rel="noopener noreferrer"
          {...stylex.props(styles.link, focus.ring)}
        >
          <span {...stylex.props(styles.linkText)}>{request.url}</span>
          <AppIcon name="external" />
        </a>
      ) : (
        <div {...stylex.props(styles.unsafe)}>
          <code {...stylex.props(styles.linkText)}>{request.url}</code>
          <span {...stylex.props(styles.error)}>Only http and https links can be opened.</span>
        </div>
      )}
    </DockCard>
  );
}

/** Compact label and control rows, answered with the Answer button or Cmd/Ctrl+Enter. */
function FormQuestion({
  request,
  title,
  context,
  pager,
  respond,
}: QuestionShell & { request: Extract<ElicitationRequest, { mode: "form" }>; title: string }) {
  const [values, setValues] = useState<Record<string, FormFieldValue>>(() =>
    initialFormValues(request.schema),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const required = new Set(request.schema.required ?? []);
  const entries = Object.entries(request.schema.properties);
  const description =
    request.schema.description && request.schema.description !== request.message
      ? request.schema.description
      : undefined;

  function updateField(key: string, value: FormFieldValue) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function submit() {
    const result = validateAndBuildContent(request.schema, values);
    if (!result.ok) {
      setErrors(result.errors);
      const firstInvalid = entries.find(([key]) => key in result.errors)?.[0];
      if (firstInvalid) {
        formRef.current
          ?.querySelector<HTMLElement>(`[data-field="${CSS.escape(firstInvalid)}"]`)
          ?.querySelector<HTMLElement>("input, select, button")
          ?.focus();
      }
      return;
    }
    respond({ action: "accept", content: result.content });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  useRequestKeys("form", (action) => {
    if (action.type === "submit") submit();
    else if (action.type === "dismiss") respond({ action: "cancel" });
  });

  return (
    <DockCard
      name="elicitation-card"
      uiSpot="request-card"
      request
      tone="accent"
      icon="input"
      title={title}
      context={context}
      aside={pager}
      actions={
        <>
          <Button type="submit" form={formId} size="small" variant="primary">
            Answer
          </Button>
          <DeclineButton respond={respond} />
          <span {...stylex.props(styles.spacer)} />
          <KeyHints
            hints={[
              [MOD_ENTER, "answer"],
              ["Esc", "skip"],
            ]}
          />
          <SkipButton respond={respond} />
        </>
      }
    >
      {description && <p {...stylex.props(styles.description)}>{description}</p>}
      <form
        id={formId}
        ref={formRef}
        noValidate
        onSubmit={onSubmit}
        aria-label={title}
        {...stylex.props(styles.rows)}
      >
        {entries.map(([key, prop]) => (
          <FormRow
            key={key}
            fieldKey={key}
            inputId={`${formId}-${key}`}
            prop={prop}
            required={required.has(key)}
            value={values[key]}
            error={errors[key]}
            onChange={(val) => updateField(key, val)}
          />
        ))}
      </form>
    </DockCard>
  );
}

const MOD_ENTER =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? "⌘Enter" : "Ctrl+Enter";

interface FormRowProps {
  fieldKey: string;
  inputId: string;
  prop: ElicitationPropertySchema;
  required: boolean;
  value: FormFieldValue | undefined;
  error?: string;
  onChange: (value: FormFieldValue) => void;
}

/** One field as a label and its control, with the description and any error under the control. */
function FormRow({ fieldKey, inputId, prop, required, value, error, onChange }: FormRowProps) {
  const labelId = `${inputId}-label`;
  const descId = prop.description ? `${inputId}-desc` : undefined;
  const errId = error ? `${inputId}-err` : undefined;
  const describedBy = [descId, errId].filter(Boolean).join(" ") || undefined;
  const isGroup = prop.type === "array" || segmentChoices(prop) !== undefined;

  return (
    <div data-field={fieldKey} {...stylex.props(styles.row)}>
      {isGroup ? (
        <span id={labelId} {...stylex.props(styles.label)}>
          {prop.title || fieldKey}
          {required && <span {...stylex.props(styles.required)}> *</span>}
        </span>
      ) : (
        <label id={labelId} htmlFor={inputId} {...stylex.props(styles.label)}>
          {prop.title || fieldKey}
          {required && <span {...stylex.props(styles.required)}> *</span>}
        </label>
      )}
      <div {...stylex.props(styles.control)}>
        <FieldControl
          inputId={inputId}
          labelId={labelId}
          prop={prop}
          value={value}
          invalid={Boolean(error)}
          describedBy={describedBy}
          onChange={onChange}
        />
        {prop.description && (
          <span id={descId} {...stylex.props(styles.fieldDesc)}>
            {prop.description}
          </span>
        )}
        {error && (
          <span id={errId} role="alert" {...stylex.props(styles.error)}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

/** The choices of a single-select short enough for a segmented control, else undefined. */
function segmentChoices(prop: ElicitationPropertySchema): SelectChoice[] | undefined {
  if (prop.type !== "string") return undefined;
  const choices = singleSelectOptions(prop);
  if (!choices || choices.length > 4) return undefined;
  if (choices.some((c) => c.description || c.label.length > SEGMENT_LABEL_MAX)) return undefined;
  return choices;
}

function FieldControl({
  inputId,
  labelId,
  prop,
  value,
  invalid,
  describedBy,
  onChange,
}: {
  inputId: string;
  labelId: string;
  prop: ElicitationPropertySchema;
  value: FormFieldValue | undefined;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: FormFieldValue) => void;
}) {
  const inputStyle = stylex.props(styles.input, invalid && styles.inputError, focus.ring);
  switch (prop.type) {
    case "boolean":
      return (
        <Toggle
          id={inputId}
          checked={Boolean(value)}
          labelledBy={labelId}
          describedBy={describedBy}
          onChange={(next) => onChange(next)}
        />
      );
    case "number":
    case "integer":
      return (
        <input
          id={inputId}
          type="number"
          step={prop.type === "integer" ? "1" : "any"}
          min={prop.minimum}
          max={prop.maximum}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          {...inputStyle}
        />
      );
    case "array": {
      const selected = Array.isArray(value) ? value : [];
      return (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would add a second label to the row.
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          {...stylex.props(styles.checks)}
        >
          {multiSelectOptions(prop).map((c) => {
            const optId = `${inputId}-${c.value}`;
            const checked = selected.includes(c.value);
            return (
              <label
                key={c.value}
                htmlFor={optId}
                title={c.description}
                {...stylex.props(styles.check)}
              >
                <Checkbox
                  id={optId}
                  checked={checked}
                  onChange={() =>
                    onChange(
                      checked ? selected.filter((v) => v !== c.value) : [...selected, c.value],
                    )
                  }
                />
                {c.label}
              </label>
            );
          })}
        </div>
      );
    }
    case "string": {
      const current = typeof value === "string" ? value : "";
      const segments = segmentChoices(prop);
      if (segments) {
        return (
          <Segmented
            value={current}
            choices={segments.map((c) => ({ value: c.value, name: c.label }))}
            onPick={onChange}
            labelledBy={labelId}
            describedBy={describedBy}
          />
        );
      }
      const choices = singleSelectOptions(prop);
      if (choices) {
        return (
          <select
            id={inputId}
            value={current}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            {...inputStyle}
          >
            <option value="">Select…</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value} title={c.description}>
                {c.label}
              </option>
            ))}
          </select>
        );
      }
      return (
        <input
          id={inputId}
          type={stringInputType(prop.format)}
          value={current}
          minLength={prop.minLength}
          maxLength={prop.maxLength}
          pattern={prop.pattern}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          {...inputStyle}
        />
      );
    }
  }
}

const styles = stylex.create({
  spacer: {
    flex: 1,
  },
  choices: {
    display: "flex",
    flexDirection: "column",
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
    marginInlineStart: `calc(-1 * ${space.sm})`,
  },
  choice: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    minHeight: sizes.controlSmall,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    color: theme.text,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  choiceOn: {
    backgroundColor: theme.surfaceHover,
  },
  choiceKey: {
    display: "inline-flex",
    justifyContent: "center",
    flexShrink: 0,
    minWidth: space.lg,
    color: theme.textMuted,
  },
  choiceKeyOn: {
    color: theme.accentStrong,
  },
  choiceLabel: {
    flexShrink: 0,
    maxWidth: "100%",
    overflowWrap: "anywhere",
  },
  choiceDesc: {
    minWidth: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  choiceGo: {
    display: "inline-flex",
    marginInlineStart: "auto",
    color: theme.textMuted,
  },
  description: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  rows: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    margin: 0,
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
  },
  row: {
    display: "grid",
    gridTemplateColumns: { default: "120px minmax(0, 360px)", [when.narrow]: "minmax(0, 1fr)" },
    alignItems: "start",
    columnGap: space.lg,
    rowGap: space.xs,
  },
  label: {
    paddingBlock: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
    overflowWrap: "anywhere",
  },
  required: {
    color: theme.error,
  },
  control: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.xxs,
    minWidth: 0,
  },
  input: {
    width: "100%",
    minHeight: sizes.controlSmall,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
  },
  inputError: {
    borderColor: theme.error,
  },
  checks: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: space.md,
    rowGap: space.xs,
    paddingBlock: space.xs,
  },
  check: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.textBody,
    fontSize: fontSize.sm,
    cursor: "pointer",
  },
  fieldDesc: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  error: {
    color: theme.error,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  link: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: "100%",
    color: theme.accent,
    fontSize: fontSize.sm,
    textDecoration: "none",
    borderRadius: radius.sm,
  },
  linkText: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  unsafe: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
});
