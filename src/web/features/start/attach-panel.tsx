/**
 * The start screen's "From a terminal" panel: the `botdepot attach` command to run in a
 * project directory, either finding the server through `server.json` or with a connect string.
 */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { ConnectInfo, LaunchAgent } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Tabs } from "../../base/controls/tabs.tsx";
import { styled } from "../../base/style/styled.ts";
import { fontSize, lineHeight, space, theme } from "../../base/style/theme.stylex.ts";
import { attachCommand } from "../../data/shell-commands.ts";
import { CommandLine } from "../../ui/components/command-line.tsx";

type Mode = "discover" | "connect";

const MODE_TABS = [
  { id: "discover", label: "This machine" },
  { id: "connect", label: "Connect string" },
] as const;

export interface AttachPanelProps {
  /** The agent the command starts; a placeholder when none is configured. */
  agent?: LaunchAgent;
  connectInfo?: ConnectInfo;
}

export function AttachPanel({ agent, connectInfo }: AttachPanelProps) {
  const [mode, setMode] = useState<Mode>("discover");
  return (
    <div {...styled("attach-panel", styles.panel)}>
      <Tabs
        label="How the agent finds the server"
        tabs={MODE_TABS}
        selected={mode}
        onSelect={setMode}
        size="small"
      >
        {mode === "discover" || !connectInfo ? (
          <>
            <CommandLine command={attachCommand(agent)} />
            <p {...stylex.props(styles.note)}>
              Reads{" "}
              <code {...stylex.props(styles.code)}>
                {connectInfo?.discoveryFile ?? "~/.config/botdepot/server.json"}
              </code>
              .
            </p>
          </>
        ) : (
          <>
            {connectInfo.urls.map((url) => (
              <CommandLine
                key={url}
                command={attachCommand(agent, { url, auth: connectInfo.auth })}
              />
            ))}
            <p {...stylex.props(styles.note)}>
              <code {...stylex.props(styles.code)}>--auth</code> is{" "}
              {connectInfo.auth.includes(".") ? (
                <>
                  <code {...stylex.props(styles.code)}>&lt;token&gt;.&lt;fingerprint&gt;</code>: the
                  token authenticates the client, the fingerprint verifies the server's certificate.
                </>
              ) : (
                <>
                  <code {...stylex.props(styles.code)}>&lt;token&gt;</code>, which authenticates the
                  client. Plain HTTP does not verify the server.
                </>
              )}
            </p>
            {connectInfo.loopbackOnly && (
              <p {...stylex.props(styles.note)}>
                Works on this machine only. Set a listen address in Settings for others.
              </p>
            )}
            {connectInfo.insecure && (
              <p {...stylex.props(styles.note, styles.warning)}>
                <AppIcon name="warning" />
                Plain HTTP: unencrypted on the network.
              </p>
            )}
          </>
        )}
      </Tabs>
    </div>
  );
}

const styles = stylex.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  note: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  warning: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.warning,
  },
  code: {
    fontFamily: theme.mono,
  },
});
