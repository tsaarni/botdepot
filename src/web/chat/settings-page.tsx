/**
 * The settings page: edit `config.yaml` from the web UI in five sections (agents, artifacts, team
 * chat, web UI, remote access), each a panel of rows. A save bar appears while there are unsaved changes.
 */
import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import type { BuiltinAgentInfo, Settings, SettingsResponse } from "../../protocol/rest-api.ts";
import type { ConfigOptionChoice } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Segmented } from "../controls/segmented.tsx";
import { TextInput } from "../controls/text-input.tsx";
import { Toggle } from "../controls/toggle.tsx";
import {
  type AgentDraft,
  draftFromSettings,
  isLoopbackAddress,
  moveItem,
  newAgentDraft,
  type SettingsDraft,
  settingsFromDraft,
} from "../settings-draft.ts";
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
import { AgentList } from "./agent-list.tsx";
import { SettingsField } from "./settings-field.tsx";
import { SettingsSection } from "./settings-section.tsx";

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
  defaultInstructions: string;
  restartNeeded: boolean;
  /** The draft as last loaded or saved, to tell whether there are unsaved changes. */
  saved: SettingsDraft;
}

/** Loads the settings on open; Save writes them, and all but the remote access settings apply at once. */
export function SettingsPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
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
    if (!draft || !loaded || !dirty || saving) return;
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

  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const discard = () => {
    if (!loaded) return;
    setDraft(loaded.saved);
    setEditing(null);
    setError(null);
  };

  const update = (patch: Partial<SettingsDraft>) =>
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  const updateUi = (patch: Partial<Settings["ui"]>) =>
    setDraft((prev) => (prev ? { ...prev, ui: { ...prev.ui, ...patch } } : prev));
  const updateAgent = (key: string, patch: Partial<AgentDraft>) =>
    setDraft((prev) =>
      prev
        ? { ...prev, agents: prev.agents.map((a) => (a.key === key ? { ...a, ...patch } : a)) }
        : prev,
    );
  const moveAgent = (from: number, to: number) =>
    setDraft((prev) => (prev ? { ...prev, agents: moveItem(prev.agents, from, to) } : prev));
  const removeAgent = (key: string) =>
    setDraft((prev) =>
      prev ? { ...prev, agents: prev.agents.filter((a) => a.key !== key) } : prev,
    );
  const addAgent = (id: string) => {
    const agent = newAgentDraft(id);
    setDraft((prev) => (prev ? { ...prev, agents: [...prev.agents, agent] } : prev));
    // A built-in agent works as it is; any other needs its fields filled in.
    setEditing(id ? null : agent.key);
  };

  return (
    <div {...styled("settings-page", styles.page)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        {...stylex.props(styles.column)}
      >
        <header>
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
        </header>

        {draft && loaded && (
          <>
            <SettingsSection
              title="Agents"
              description="The agents the start page offers, in this order."
            >
              <SettingsField
                label="Start agents from the web UI"
                description="Agents run on this server's host, as the user running the server."
                control={(ids) => (
                  <Toggle
                    id={ids.control}
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    checked={draft.launch}
                    onChange={(launch) => update({ launch })}
                  />
                )}
              />
              <AgentList
                agents={draft.agents}
                builtins={loaded.builtinAgents}
                editing={editing}
                onEdit={setEditing}
                onChange={updateAgent}
                onMove={moveAgent}
                onRemove={removeAgent}
                onAdd={addAgent}
              />
            </SettingsSection>

            <SettingsSection
              title="Artifacts"
              description="How connected agents learn to send diagrams and files here."
            >
              <SettingsField
                label="Send agent instructions"
                description="Each new session starts with instructions on diagrams, MDX, and submitting artifacts."
                control={(ids) => (
                  <Toggle
                    id={ids.control}
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    checked={draft.instructions}
                    onChange={(instructions) => update({ instructions })}
                  />
                )}
              />
              {draft.instructions && (
                <InstructionsField
                  template={draft.instructionsTemplate}
                  defaultTemplate={loaded.defaultInstructions}
                  onChange={(instructionsTemplate) => update({ instructionsTemplate })}
                />
              )}
              <SettingsField
                label="Agents submit artifacts with"
                description={chosenDescription(TOOL_CHOICES, draft.tools)}
                control={(ids) => (
                  <Segmented
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    value={draft.tools}
                    choices={TOOL_CHOICES}
                    onPick={(value) => update({ tools: value === "cli" ? "cli" : "mcp" })}
                  />
                )}
              />
            </SettingsSection>

            <SettingsSection
              title="Team chat"
              description="Limits per chat, counted from your last prompt there. When one is reached, agents stop posting to each other until you send a prompt. 0 turns a limit off."
            >
              <SettingsField
                label="Agent posts"
                description="Posts that wake an agent. Posts to you do not count."
                control={(ids) => (
                  <div {...stylex.props(styles.numberBox)}>
                    <TextInput
                      id={ids.control}
                      describedBy={ids.description}
                      value={draft.teamChatPosts}
                      numeric
                      onChange={(teamChatPosts) => update({ teamChatPosts })}
                    />
                  </div>
                )}
              />
              <SettingsField
                label="Minutes"
                description="Time the agents may keep posting to each other."
                control={(ids) => (
                  <div {...stylex.props(styles.numberBox)}>
                    <TextInput
                      id={ids.control}
                      describedBy={ids.description}
                      value={draft.teamChatMinutes}
                      numeric
                      onChange={(teamChatMinutes) => update({ teamChatMinutes })}
                    />
                  </div>
                )}
              />
            </SettingsSection>

            <SettingsSection
              title="Web UI"
              description="Applies to every browser that opens BotDepot."
            >
              <SettingsField
                label="Color scheme"
                description={chosenDescription(COLOR_SCHEME_CHOICES, draft.ui.colorScheme)}
                control={(ids) => (
                  <Segmented
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    value={draft.ui.colorScheme}
                    choices={COLOR_SCHEME_CHOICES}
                    onPick={(value) => updateUi({ colorScheme: colorSchemeOf(value) })}
                  />
                )}
              />
              <SettingsField
                label="Text field keys"
                description={chosenDescription(LINE_EDITING_CHOICES, draft.ui.lineEditing)}
                control={(ids) => (
                  <Segmented
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    value={draft.ui.lineEditing}
                    choices={LINE_EDITING_CHOICES}
                    onPick={(value) =>
                      updateUi({ lineEditing: value === "browser" ? "browser" : "readline" })
                    }
                  />
                )}
              />
              <SettingsField
                label="Work steps"
                description={chosenDescription(WORK_STEPS_CHOICES, draft.ui.workSteps)}
                control={(ids) => (
                  <Segmented
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    value={draft.ui.workSteps}
                    choices={WORK_STEPS_CHOICES}
                    onPick={(value) => updateUi({ workSteps: workStepsOf(value) })}
                  />
                )}
              />
            </SettingsSection>

            <SettingsSection
              title="Remote access"
              description="Where the server listens for browsers and agents. Applies after a restart."
              notice={
                <>
                  <ExposureAlert network={!isLoopbackAddress(draft.listenAddress)} />
                  {loaded.restartNeeded && (
                    <p role="status" {...stylex.props(styles.notice)}>
                      <AppIcon name="warning" />
                      Restart the server to apply these settings.
                    </p>
                  )}
                </>
              }
            >
              <SettingsField
                label="Listen address"
                description="host:port. 0.0.0.0 opens it to the network."
                control={(ids) => (
                  <div {...stylex.props(styles.inputBox)}>
                    <TextInput
                      id={ids.control}
                      describedBy={ids.description}
                      value={draft.listenAddress}
                      placeholder="127.0.0.1:5173"
                      mono
                      onChange={(listenAddress) => update({ listenAddress })}
                    />
                  </div>
                )}
              />
              <SettingsField
                label="HTTPS"
                description="Uses a generated certificate unless you set one."
                control={(ids) => (
                  <Toggle
                    id={ids.control}
                    labelledBy={ids.label}
                    describedBy={ids.description}
                    checked={!draft.insecure}
                    onChange={(https) => update({ insecure: !https })}
                  />
                )}
              />
              {!draft.insecure && (
                <>
                  <SettingsField
                    label="TLS certificate"
                    description="A PEM file."
                    control={(ids) => (
                      <div {...stylex.props(styles.inputBox)}>
                        <TextInput
                          id={ids.control}
                          describedBy={ids.description}
                          value={draft.tlsCert}
                          placeholder="Generated"
                          mono
                          onChange={(tlsCert) => update({ tlsCert })}
                        />
                      </div>
                    )}
                  />
                  <SettingsField
                    label="TLS key"
                    description="The certificate's private key, a PEM file."
                    control={(ids) => (
                      <div {...stylex.props(styles.inputBox)}>
                        <TextInput
                          id={ids.control}
                          describedBy={ids.description}
                          value={draft.tlsKey}
                          placeholder="Generated"
                          mono
                          onChange={(tlsKey) => update({ tlsKey })}
                        />
                      </div>
                    )}
                  />
                </>
              )}
              <SettingsField
                label="Auth token"
                description="Used by botdepot attach --connect. Clear it and restart to generate a new one."
                control={(ids) => (
                  <div {...stylex.props(styles.inputBox)}>
                    <TextInput
                      id={ids.control}
                      describedBy={ids.description}
                      value={draft.authToken}
                      placeholder="Generated"
                      mono
                      onChange={(authToken) => update({ authToken })}
                    />
                  </div>
                )}
              />
            </SettingsSection>
          </>
        )}

        {!loaded && error && (
          <p role="alert" {...stylex.props(styles.status, styles.error)}>
            <AppIcon name="failed" />
            {error}
          </p>
        )}

        {loaded && (dirty || error) && (
          <div {...styled("save-bar", styles.saveBar)}>
            {error ? (
              <p role="alert" {...stylex.props(styles.status, styles.error)}>
                <AppIcon name="failed" />
                {error}
              </p>
            ) : (
              <p role="status" {...stylex.props(styles.status)}>
                Unsaved changes
              </p>
            )}
            <Button variant="ghost" onClick={discard} disabled={saving}>
              Discard
            </Button>
            <Button type="submit" variant="primary" disabled={!dirty || saving}>
              <AppIcon name={saving ? "running" : "check"} />
              Save
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}

/**
 * The agent instructions: BotDepot's, or the user's own copy, which replaces it. Customize starts
 * the copy from BotDepot's text; Reset drops it.
 */
function InstructionsField({
  template,
  defaultTemplate,
  onChange,
}: {
  template: string | null;
  defaultTemplate: string;
  onChange: (template: string | null) => void;
}) {
  if (template === null) {
    return (
      <SettingsField
        label="Agent instructions"
        description="BotDepot's own. Customize it to edit a copy that replaces it."
        control={() => (
          <Button onClick={() => onChange(defaultTemplate)}>
            <AppIcon name="edit" />
            Customize
          </Button>
        )}
      />
    );
  }
  return (
    <SettingsField
      label="Agent instructions"
      description={
        <>
          Your copy replaces BotDepot's. Lines between{" "}
          <code {...stylex.props(styles.code)}>{"{{#mcp}}"}</code> and{" "}
          <code {...stylex.props(styles.code)}>{"{{/mcp}}"}</code>, or the same with{" "}
          <code {...stylex.props(styles.code)}>cli</code>, apply only to that tool channel.
        </>
      }
      layout="wide"
      control={(ids) => (
        <div {...stylex.props(styles.promptEditor)}>
          <TextInput
            id={ids.control}
            describedBy={ids.description}
            value={template}
            mono
            multiline
            onChange={onChange}
          />
          <div>
            <Button variant="ghost" onClick={() => onChange(null)}>
              <AppIcon name="rewind" />
              Reset to default
            </Button>
          </div>
        </div>
      )}
    />
  );
}

/** The description of the chosen value, shown under the setting's name. */
function chosenDescription(
  choices: readonly ConfigOptionChoice[],
  value: string,
): string | undefined {
  return choices.find((c) => c.value === value)?.description;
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

const COLOR_SCHEME_CHOICES: ConfigOptionChoice[] = [
  { value: "system", name: "System", description: "Follows the browser." },
  { value: "light", name: "Light", description: "Always light." },
  { value: "dark", name: "Dark", description: "Always dark." },
];

function colorSchemeOf(value: string): Settings["ui"]["colorScheme"] {
  return value === "light" || value === "dark" ? value : "system";
}

function workStepsOf(value: string): Settings["ui"]["workSteps"] {
  return value === "folded" || value === "tools" ? value : "steps";
}

const WORK_STEPS_CHOICES: ConfigOptionChoice[] = [
  {
    value: "folded",
    name: "Folded",
    description: "Hide each turn's work trace under one summary line.",
  },
  {
    value: "steps",
    name: "Steps",
    description: "Show thoughts and narration, with tool runs folded.",
  },
  {
    value: "tools",
    name: "Tools",
    description: "Show thoughts, narration, and each tool call card.",
  },
];

const LINE_EDITING_CHOICES: ConfigOptionChoice[] = [
  {
    value: "readline",
    name: "Readline",
    description: "Shell keys such as Ctrl-A, Ctrl-K, and Ctrl-W.",
  },
  {
    value: "browser",
    name: "Browser",
    description: "The browser's own keys.",
  },
];

const TOOL_CHOICES: ConfigOptionChoice[] = [
  {
    value: "mcp",
    name: "MCP tools",
    description: "Agents call BotDepot's MCP tools.",
  },
  {
    value: "cli",
    name: "Shell commands",
    description: "For agents without MCP.",
  },
];

const styles = stylex.create({
  page: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: space.xl3,
    paddingInline: space.xl2,
  },
  column: {
    display: "flex",
    flexDirection: "column",
    gap: space.xl2,
    width: "100%",
    maxWidth: sizes.textWidth,
    paddingBottom: space.xl4,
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
  promptEditor: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  inputBox: {
    width: "min(100%, 240px)",
  },
  numberBox: {
    width: "80px",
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
  notice: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    margin: 0,
    color: theme.warning,
    fontSize: fontSize.sm,
  },
  /** Stays at the bottom of the window while there are unsaved changes. */
  saveBar: {
    position: "sticky",
    bottom: space.lg,
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInlineStart: space.lg,
    paddingInlineEnd: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderStrong,
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceRaised,
    boxShadow: theme.shadowRaised,
  },
  status: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
    margin: 0,
    color: theme.textBody,
    fontSize: fontSize.sm,
  },
  error: {
    color: theme.error,
  },
});
