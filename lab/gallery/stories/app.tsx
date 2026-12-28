/** The story of the whole app, with the sample sessions. */
import * as stylex from "@stylexjs/stylex";
import { App } from "../../../src/web/app/app.tsx";
import { theme } from "../../../src/web/base/style/theme.stylex.ts";
import type { StoryGroup } from "../story.tsx";

export const appStories: StoryGroup = {
  id: "app",
  title: "The app",
  folders: ["src/web/app", "src/web/document-page"],
  stories: [
    {
      file: "src/web/app/app.tsx",
      hint: "This is the real app with sample sessions. Open the sessions, the team, a menu, or a file that the reply links.",
      wide: true,
      covers: [
        "src/web/app/session-workspace.tsx",
        "src/web/features/composer/composer.tsx",
        "src/web/features/composer/picker-trigger.tsx",
        "src/web/features/dock/dock.tsx",
        "src/web/features/dock/request-card.tsx",
        "src/web/features/sessions/folder-launch.tsx",
        "src/web/features/sessions/session-card.tsx",
        "src/web/features/sessions/session-header.tsx",
        "src/web/features/sessions/session-menu.tsx",
        "src/web/features/sessions/sidebar.tsx",
        "src/web/features/sessions/steps-button.tsx",
        "src/web/features/start/start-screen.tsx",
        "src/web/features/timeline/message-meta.tsx",
        "src/web/features/timeline/message-step.tsx",
        "src/web/features/timeline/notice.tsx",
        "src/web/features/timeline/timeline.tsx",
        "src/web/features/timeline/turn-rail.tsx",
        "src/web/features/timeline/turn-steps.tsx",
        "src/web/features/timeline/turn-view.tsx",
        "src/web/features/viewer/file-drawer.tsx",
        "src/web/features/viewer/file-view.tsx",
      ],
      show: () => (
        <div {...stylex.props(s.frame)}>
          <App />
        </div>
      ),
    },
  ],
};

const s = stylex.create({
  // The app's drawer is fixed to the window, and here to the frame.
  frame: {
    contain: "layout",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
});
