/** The settings page: edit `config.yaml` (agents, orientation, tools, appearance, remote access) from the web UI. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { BuiltinAgentInfo, Settings, SettingsResponse } from "../../protocol/rest-api.ts";
import type { ConfigOptionChoice } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import {
  type AgentDraft,
  draftFromSettings,
  isLoopbackAddress,
  joinArgs,
  newAgentDraft,
  type SettingsDraft,
  settingsFromDraft,
} from "../settings-draft.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { SettingRow } from "./setting-row.tsx";

async function requestSettings(init?: RequestInit): Promise<SettingsResponse> {
  const res = await fetch("/api/settings", {
    ...init,
    headers: { "X-Botdepot-UI": "1", "Content-Type": "application/json" },
  });
  const body = (await res.json()) as SettingsResponse | { error: string };
  if ("error" in body) throw new Error(body.error);
  return body;
}

interface Loaded {
  builtinAgents: BuiltinAgentInfo[];
  displayPath: string;
  restartNeeded: boolean;
  /** The draft as last loaded or saved, to tell whether there are unsaved changes. */
  saved: SettingsDraft;
}

/** Loads the settings on open; Save writes them, and all but the listener settings apply at once. */
export function SettingsPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    requestSettings().then(
      (res) => {
        if (cancelled) return;
        const initial = draftFromSettings(res.settings);
        setLoaded({ ...res, saved: initial });
        setDraft(initial);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const dirty = Boolean(draft && loaded && JSON.stringify(draft) !== JSON.stringify(loaded.saved));

  const save = () => {
    if (!draft || !loaded || saving) return;
    setError(null);
    let body: string;
    try {
      body = JSON.stringify(settingsFromDraft(draft));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setSaving(true);
    requestSettings({ method: "PUT", body }).then(
      (res) => {
        setSaving(false);
        setLoaded({ ...res, saved: draft });
      },
      (err: unknown) => {
        setSaving(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  const update = (patch: Partial<SettingsDraft>) =>
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  const updateAgent = (key: string, patch: Partial<AgentDraft>) =>
    setDraft((prev) =>
      prev
        ? { ...prev, agents: prev.agents.map((a) => (a.key === key ? { ...a, ...patch } : a)) }
        : prev,
    );
  const moveAgentUp = (index: number) =>
    setDraft((prev) => {
      if (!prev || index === 0) return prev;
      const agents = [...prev.agents];
      [agents[index - 1], agents[index]] = [agents[index], agents[index - 1]];
      return { ...prev, agents };
    });
  const removeAgent = (key: string) =>
    setDraft((prev) =>
      prev ? { ...prev, agents: prev.agents.filter((a) => a.key !== key) } : prev,
    );
  const addAgent = (id: string) =>
    setDraft((prev) => (prev ? { ...prev, agents: [...prev.agents, newAgentDraft(id)] } : prev));

  const missingBuiltins =
    loaded && draft
      ? loaded.builtinAgents.filter((b) => !draft.agents.some((a) => a.id.trim() === b.id))
      : [];

  return (
    <div {...styled("settings-page", styles.page)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        {...stylex.props(styles.column)}
      >
        <h1 {...stylex.props(styles.heading)}>Settings</h1>
        <p {...stylex.props(styles.lead)}>
          {loaded ? (
            <>
              Saved to <code {...stylex.props(styles.code)}>{loaded.displayPath}</code>.
            </>
          ) : (
            "Loading…"
          )}
        </p>

        {draft && loaded && (
          <>
            <Section title="Agents" hint="Listed on the start page in this order.">
              <Checkbox
                checked={draft.launch}
                onChange={(launch) => update({ launch })}
                label="Start agents from the web UI"
              />
              {draft.agents.length === 0 && (
                <p {...stylex.props(styles.hint)}>No agents. Add one below.</p>
              )}
              {draft.agents.map((agent, index) => (
                <AgentCard
                  key={agent.key}
                  agent={agent}
                  builtin={loaded.builtinAgents.find((b) => b.id === agent.id.trim())}
                  first={index === 0}
                  onChange={(patch) => updateAgent(agent.key, patch)}
                  onMoveUp={() => moveAgentUp(index)}
                  onRemove={() => removeAgent(agent.key)}
                />
              ))}
              <div {...stylex.props(styles.addRow)}>
                {missingBuiltins.map((b) => (
                  <Button key={b.id} size="small" onClick={() => addAgent(b.id)}>
                    <AppIcon name="add" />
                    {b.name}
                  </Button>
                ))}
                <Button size="small" onClick={() => addAgent("")}>
                  <AppIcon name="add" />
                  Other agent
                </Button>
              </div>
            </Section>

            <Section title="Agent orientation">
              <Checkbox
                checked={draft.orientation}
                onChange={(orientation) => update({ orientation })}
                label="Teach connected agents to write diagrams and MDX"
              />
              <ToolsField value={draft.tools} onChange={(tools) => update({ tools })} />
            </Section>

            <Section title="Appearance">
              <div {...stylex.props(styles.flush)}>
                <SettingRow
                  option={{
                    id: "colorScheme",
                    name: "Color scheme",
                    currentValue: draft.colorScheme,
                    options: COLOR_SCHEME_CHOICES,
                  }}
                  onPick={(value) => update({ colorScheme: colorSchemeOf(value) })}
                  onDescribe={() => {}}
                />
              </div>
            </Section>

            <Section title="Listener" hint="Applies after a restart.">
              <ExposureAlert network={!isLoopbackAddress(draft.listenAddress)} />
              <TextField
                label="Listen address"
                value={draft.listenAddress}
                placeholder="127.0.0.1:5173"
                onChange={(listenAddress) => update({ listenAddress })}
              />
              <Checkbox
                checked={draft.insecure}
                onChange={(insecure) => update({ insecure })}
                label="Plain HTTP (no TLS)"
              />
              <div {...stylex.props(styles.pair)}>
                <TextField
                  label="TLS certificate"
                  value={draft.tlsCert}
                  placeholder={draft.insecure ? "Not used" : "Generated"}
                  disabled={draft.insecure}
                  onChange={(tlsCert) => update({ tlsCert })}
                />
                <TextField
                  label="TLS key"
                  value={draft.tlsKey}
                  placeholder={draft.insecure ? "Not used" : "Generated"}
                  disabled={draft.insecure}
                  onChange={(tlsKey) => update({ tlsKey })}
                />
              </div>
              <TextField
                label="Auth token"
                value={draft.authToken}
                placeholder="Generated"
                onChange={(authToken) => update({ authToken })}
              />
            </Section>
          </>
        )}

        <div {...styled("settings-footer", styles.footer)}>
          {draft && (
            <Button type="submit" variant="primary" disabled={!dirty || saving}>
              <AppIcon name={saving ? "running" : "check"} />
              Save
            </Button>
          )}
          {error ? (
            <p role="alert" {...stylex.props(styles.status, styles.error)}>
              <AppIcon name="failed" />
              {error}
            </p>
          ) : loaded?.restartNeeded ? (
            <p role="status" {...stylex.props(styles.status, styles.warning)}>
              <AppIcon name="warning" />
              Restart the server to apply the listener settings.
            </p>
          ) : draft && !dirty ? (
            <p role="status" {...stylex.props(styles.status)}>
              <AppIcon name="done" />
              Up to date
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}

/**
 * The web UI has no login, and its agents run commands as the server's user: whoever reaches the
 * listener can run them. A network address extends that to everyone on the network.
 */
function ExposureAlert({ network }: { network: boolean }) {
  return (
    <p role="note" {...styled("exposure-alert", styles.alert)}>
      <AppIcon name="caution" size={16} />
      <span>
        <strong>No login supported yet.</strong>{" "}
        {network
          ? "Anyone on the network can run commands as the user running this server."
          : "Anyone on this machine can run commands as the user running this server."}
      </span>
    </p>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} {...stylex.props(styles.section)}>
      <h2 id={id} {...stylex.props(styles.caps)}>
        {title}
      </h2>
      {hint && <p {...stylex.props(styles.hint)}>{hint}</p>}
      <div {...stylex.props(styles.stack)}>{children}</div>
    </section>
  );
}

interface AgentCardProps {
  agent: AgentDraft;
  builtin?: BuiltinAgentInfo;
  first: boolean;
  onChange: (patch: Partial<AgentDraft>) => void;
  onMoveUp: () => void;
  onRemove: () => void;
}

/** One agent's fields. For a built-in id, empty fields show the built-in values they fall back to. */
function AgentCard({ agent, builtin, first, onChange, onMoveUp, onRemove }: AgentCardProps) {
  const title = agent.name.trim() || builtin?.name || agent.id.trim() || "New agent";
  const required = builtin ? undefined : "Required";
  return (
    <fieldset {...styled("agent-settings", styles.card)}>
      <legend {...stylex.props(styles.srOnly)}>{title}</legend>
      <div {...stylex.props(styles.cardHeader)}>
        <span {...stylex.props(styles.cardTitle)}>{title}</span>
        {builtin && <span {...stylex.props(styles.badge)}>built in</span>}
        <span {...stylex.props(styles.grow)} />
        <IconAction icon="up" label={`Move ${title} up`} onClick={onMoveUp} disabled={first} />
        <IconAction icon="trash" label={`Remove ${title}`} tone="danger" onClick={onRemove} />
      </div>
      <div {...stylex.props(styles.pair)}>
        <TextField
          label="Id"
          value={agent.id}
          placeholder="Required (claude, kiro, agy, pi, or your own)"
          mono
          onChange={(id) => onChange({ id })}
        />
        <TextField
          label="Name"
          value={agent.name}
          placeholder={builtin?.name ?? required}
          onChange={(name) => onChange({ name })}
        />
      </div>
      <TextField
        label="Command"
        value={agent.command}
        placeholder={builtin?.command ?? required}
        mono
        onChange={(command) => onChange({ command })}
      />
      <TextField
        label="Arguments"
        value={agent.args}
        placeholder={builtin ? joinArgs(builtin.args) : undefined}
        mono
        onChange={(args) => onChange({ args })}
      />
      <TextField
        label="Environment"
        value={agent.env}
        placeholder="NAME=value, one per line"
        mono
        multiline
        onChange={(env) => onChange({ env })}
      />
    </fieldset>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
  /** Greyed out: the field does not apply with the current settings. */
  disabled?: boolean;
  onChange: (value: string) => void;
}

function TextField({
  label,
  value,
  placeholder,
  mono,
  multiline,
  disabled,
  onChange,
}: TextFieldProps) {
  const id = useId();
  const inputStyles = stylex.props(
    styles.input,
    disabled && styles.inputDisabled,
    mono && styles.mono,
    multiline && styles.textarea,
    focus.ring,
  );
  return (
    <div {...stylex.props(styles.field)}>
      <label htmlFor={id} {...stylex.props(styles.label, disabled && styles.labelDisabled)}>
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          rows={Math.max(2, value.split("\n").length)}
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          {...inputStyles}
        />
      ) : (
        <input
          id={id}
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...inputStyles}
        />
      )}
    </div>
  );
}

const COLOR_SCHEME_CHOICES: ConfigOptionChoice[] = [
  { value: "system", name: "System" },
  { value: "light", name: "Light" },
  { value: "dark", name: "Dark" },
];

function colorSchemeOf(value: string): Settings["colorScheme"] {
  return value === "light" || value === "dark" ? value : "system";
}

const TOOL_CHOICES: ConfigOptionChoice[] = [
  {
    value: "mcp",
    name: "MCP tools",
    description: "Agents call BotDepot directly. Use this unless your agent lacks MCP.",
  },
  {
    value: "cli",
    name: "Shell commands",
    description:
      "For agents without MCP. Install botdepot where they run; they call it in their shell.",
  },
];

/** How agents submit diagrams: a segmented choice, with the description of the hovered or selected one. */
function ToolsField({
  value,
  onChange,
}: {
  value: Settings["tools"];
  onChange: (value: Settings["tools"]) => void;
}) {
  const [hint, setHint] = useState<string | undefined>();
  const selected = TOOL_CHOICES.find((c) => c.value === value);
  return (
    <div {...stylex.props(styles.flush)}>
      <SettingRow
        option={{
          id: "tools",
          name: "Agents submit diagrams with",
          currentValue: value,
          options: TOOL_CHOICES,
        }}
        onPick={(picked) => onChange(picked === "cli" ? "cli" : "mcp")}
        onDescribe={setHint}
      />
      <p {...stylex.props(styles.hint, styles.choiceHint)}>{hint ?? selected?.description}</p>
    </div>
  );
}

function Checkbox({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label {...stylex.props(styles.checkboxRow)}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        {...stylex.props(styles.checkbox, focus.ring)}
      />
      {label}
    </label>
  );
}

const styles = stylex.create({
  page: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    display: "flex",
    justifyContent: "center",
    paddingBlock: `${space.xl3} ${space.xl3}`,
    paddingInline: space.xl2,
  },
  column: {
    width: "100%",
    maxWidth: sizes.textWidth,
  },
  heading: {
    margin: 0,
    marginBottom: space.sm,
    color: theme.text,
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.tight,
    lineHeight: lineHeight.tight,
  },
  lead: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.base,
    lineHeight: lineHeight.normal,
  },
  code: {
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    color: theme.text,
  },
  section: {
    marginTop: space.xl2,
  },
  caps: {
    margin: 0,
    marginBottom: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  hint: {
    margin: 0,
    marginBottom: space.md,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  stack: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    minWidth: 0,
    margin: 0,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
  },
  cardHeader: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
  },
  cardTitle: {
    color: theme.text,
    fontSize: fontSize.base,
    fontWeight: fontWeight.semibold,
  },
  badge: {
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  grow: {
    flex: 1,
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
  label: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  input: {
    minHeight: sizes.control,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":focus": theme.accent },
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    outline: "none",
  },
  inputDisabled: {
    borderColor: theme.border,
    backgroundColor: theme.surface,
    color: theme.textMuted,
    cursor: "not-allowed",
  },
  labelDisabled: {
    opacity: 0.6,
  },
  mono: {
    fontFamily: theme.mono,
  },
  textarea: {
    resize: "vertical",
    lineHeight: lineHeight.normal,
  },
  addRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
  },
  /** Cancels `SettingRow`'s inset so the choice lines up with the checkboxes. */
  flush: {
    marginInline: `calc(-1 * ${space.sm})`,
  },
  choiceHint: {
    marginBottom: 0,
    paddingInline: space.sm,
  },
  checkboxRow: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    color: theme.textBody,
    fontSize: fontSize.sm,
    cursor: "pointer",
  },
  checkbox: {
    margin: 0,
    accentColor: theme.accent,
  },
  alert: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    margin: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: space.md,
    marginTop: space.xl2,
    paddingBlock: space.md,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    backgroundColor: theme.canvas,
  },
  status: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  error: {
    color: theme.error,
  },
  warning: {
    color: theme.warning,
  },
});
