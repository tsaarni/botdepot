/** End-to-end browser tests against the mock agent: replies, traces, permissions, steering, slash commands, continuing, the turn rail, and the drawer. */
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { attachMockAgent, UiClient } from "../mock-agent/presets.ts";

/** The mock agent runs in the repository, so its sessions are grouped under the checkout's name. */
const repoDirName = path.basename(process.cwd());

/** This run's test server config dir, where `attach` finds its `server.json` (see `scripts/test-server.ts`). */
const testConfigDir = path.join(
  process.cwd(),
  ".cache",
  "test-run",
  process.env.BOTDEPOT_TEST_PORT ?? "",
  "config",
);

/** Run `botdepot attach` with the mock agent; `attachArgs` go before `--`, `agentArgs` after the agent command. */
/**
 * Mock agent flags that give it its own agent name, for a test that picks config values: they are
 * remembered per agent name, and later tests expect the mock's defaults.
 */
function ownAgentName(name: string): string[] {
  return ["--set", `agentInfo.name="${name}"`, "--set", 'agentInfo.title="Mock Agent"'];
}

function attach(attachArgs: string[] = [], agentArgs: string[] = []) {
  return attachMockAgent({ configDir: testConfigDir, attachArgs, agentArgs });
}

test("streams mock replies, folds work trace, and handles permissions", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);

    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("hello world");
    await composer.press("Enter");

    await expect(page.getByText("Echo (instant)")).toBeVisible();
    await expect(page.getByText("hello world").last()).toBeVisible();

    // Thoughts stay visible; the tool calls after them fold under a one-line summary.
    await expect(page.getByText('Thinking about: "hello world"', { exact: false })).toBeVisible();
    const toolRun = page.getByRole("button", { name: "Inspect workspace", exact: true });
    await expect(toolRun).toHaveAttribute("aria-expanded", "false");
    await toolRun.click();
    await expect(page.getByRole("button", { name: /Inspect workspace.*completed/i })).toBeVisible();

    // Trigger a permission request and approve it.
    // Enter first completes the command, which takes an optional argument, then sends it.
    await composer.fill("/permission");
    await composer.press("Enter");
    await composer.press("Enter");
    await expect(page.getByRole("alert")).toContainText("Run mock command: echo hello");
    await page.getByRole("button", { name: "Allow once" }).click();
    await expect(page.getByRole("alert")).toBeHidden();
    await expect(page.getByText(/Permission outcome/)).toBeVisible();

    // Trigger file excerpt, prose file link, and rich diff tool_call card.
    await composer.fill("/diff");
    await composer.press("Enter");
    await expect(page.getByText("File & Diff Demo")).toBeVisible();
    await expect(page.getByText("Package header")).toBeVisible();

    // Expand the turn's folded tool call and verify the inline diff renders.
    await page.getByRole("button", { name: "Update package version", exact: true }).click();
    await page.getByRole("button", { name: /Update package version.*completed/i }).click();
    await expect(page.getByText("+1", { exact: true })).toBeVisible();
    await expect(page.getByText("-1", { exact: true })).toBeVisible();

    // Click the prose link to DESIGN.md to open the right-side FileDrawer.
    await page.getByRole("link", { name: "DESIGN.md" }).click();
    const drawer = page.getByRole("complementary", { name: /File viewer: docs\/DESIGN\.md/i });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Preview" }).click();
    await expect(drawer.getByRole("heading", { name: "BotDepot Design" })).toBeVisible();

    // Expand to full view, verify Escape restores split view, then close.
    await drawer.getByRole("button", { name: "Expand file viewer" }).click();
    await expect(drawer).toHaveAttribute("data-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(drawer).not.toHaveAttribute("data-expanded", "true");
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "Close file viewer" }).click();
    await expect(drawer).toBeHidden();

    // Trigger FileTree, alert blockquote, and Columns components demo.
    await composer.fill("/markdown");
    await composer.press("Enter");
    await expect(page.getByRole("heading", { name: "Components Demo", exact: true })).toBeVisible();
    await expect(page.getByRole("note")).toContainText("Vendored alert callout from yapparatus.");
    await expect(page.locator(".file-tree")).toBeVisible();
    await expect(page.locator(".file-tree")).toContainText("server/");
    await expect(page.locator(".file-tree")).toContainText("backend handlers");
    await expect(page.locator(".file-tree")).toContainText("mdx.ts");

    // Columns shows both panels side by side, each named by its label.
    await expect(page.getByRole("region", { name: "Before", exact: true })).toContainText(
      "await db.get(id)",
    );
    await expect(page.getByRole("region", { name: "After", exact: true })).toContainText(
      "await cache.get(id)",
    );
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("shows thoughts and narration and folds each run of tool calls under a summary", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("/tools 6");
    await composer.press("Enter");
    await expect(page.getByText("Ran 6 tool calls.")).toBeVisible();

    // The narration between tool runs stays visible and renders Markdown file:// links.
    const narration = page.getByText(
      "Checked 3 of 6, editing package.json. Going on with the rest.",
    );
    await expect(narration).toBeVisible();
    await page.getByRole("link", { name: "package.json" }).click();
    const drawer = page.getByRole("complementary", { name: /File viewer: package\.json/i });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Close file viewer" }).click();
    await expect(drawer).toBeHidden();

    // A long thought is clamped until the user asks for the rest.
    const more = page.getByRole("button", { name: "Show more" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await expect(page.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    // Each run of tool calls folds under what it did, with failures named in text.
    const firstRun = page.getByRole("button", { name: "Read 2 files, searched once" });
    await expect(firstRun).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: /Edit package\.json.*completed/i })).toHaveCount(
      0,
    );
    const secondRun = page.getByRole("button", { name: /Edited 1 file, ran 2 commands.*1 failed/ });
    await secondRun.click();
    await expect(
      page.getByRole("button", { name: /Edit package\.json.*completed/i }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /pnpm lint.*failed/i })).toBeVisible();

    // Cycling work steps: steps -> tools (tool cards open, bodies closed) -> folded -> steps.
    // The top-bar button is an ephemeral override; reloading returns to the configured default.
    await page.getByRole("button", { name: "Show tool calls" }).click();
    await expect(firstRun).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("button", { name: /Edit package\.json.*completed/i }),
    ).toHaveAttribute("aria-expanded", "false");

    await page.getByRole("button", { name: "Fold work steps" }).click();
    await expect(narration).toHaveCount(0);
    await expect(page.getByText("Ran 6 tool calls.")).toBeVisible();
    const folded = page.getByRole("button", { name: /^1 thought, .*1 failed/ });
    await expect(folded).toHaveAttribute("aria-expanded", "false");
    await folded.click();
    await expect(narration).toBeVisible();
    await page.getByRole("button", { name: "Show work steps" }).click();
    await expect(folded).toHaveCount(0);
    await expect(narration).toBeVisible();

    await page.getByRole("button", { name: "Show tool calls" }).click();
    await page.getByRole("button", { name: "Fold work steps" }).click();
    await expect(narration).toHaveCount(0);
    await page.reload();
    await expect(narration).toBeVisible();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("dock starts as a compact composer, expands on demand, aligns actions, and never covers the end", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const panel = page.locator(".dock-panel");
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    const sendButton = page.locator(".send-button");
    await page.mouse.move(400, 200);
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toHaveAttribute("placeholder", /Message the agent/);
    await expect(sendButton).toBeVisible();
    expect(await sendButton.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      "rgba(0, 0, 0, 0)",
    );

    // Typing outside a text field focuses the minimized prompt without expanding the dock.
    await page.keyboard.press("h");
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue("h");

    // Sending with Enter or the send button works in the minimized bar and keeps it minimized.
    await page.keyboard.type("ello compact");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toBeFocused();
    await page.keyboard.type("hello again");
    await sendButton.click();
    await expect(page.getByText("Echo (instant)")).toHaveCount(2);
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toBeFocused();

    // The pointer near the bottom does not expand the dock.
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("no viewport");
    await page.mouse.move(viewport.width / 2, viewport.height - 20);
    await expect(panel).toHaveAttribute("data-open", "false");

    // Clicking the text field expands the full composer, keeps Send at the exact same square plate
    // size and horizontal position with its accent background, and preserves any draft in the prompt.
    await page.keyboard.type("keep me");
    const compactSend = await sendButton.boundingBox();
    await prompt.click();
    await expect(panel).toHaveAttribute("data-open", "true");
    await expect(prompt).toHaveValue("keep me");
    await expect(page.getByRole("button", { name: /^Model: Instant/ })).toBeVisible();
    const expandedSend = await sendButton.boundingBox();
    expect(compactSend && expandedSend).toBeTruthy();
    if (compactSend && expandedSend) {
      expect(Math.abs(compactSend.x - expandedSend.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(compactSend.width - expandedSend.width)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(compactSend.height - expandedSend.height)).toBeLessThanOrEqual(0.5);
    }
    expect(await sendButton.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
      "rgba(0, 0, 0, 0)",
    );

    // Clicking outside minimizes the expanded dock and keeps the draft in the compact bar.
    await page.locator(".timeline-scroller").click({ position: { x: 20, y: 20 } });
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toHaveValue("keep me");

    // Escape in the prompt minimizes it too, also with a draft.
    await prompt.click();
    await expect(panel).toHaveAttribute("data-open", "true");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect(prompt).toHaveValue("keep me");
    await prompt.fill("");

    // At the end, expanding lifts the last line of the reply above the expanded dock.
    const scroller = page.locator(".timeline-scroller");
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const lastReply = page.getByText("Hello from the mock agent").last();
    const beforeOpen = await lastReply.boundingBox();
    await prompt.click();
    await expect(panel).toHaveAttribute("data-open", "true");
    const last = await lastReply.boundingBox();
    const open = await panel.boundingBox();
    expect(last && open && last.y + last.height <= open.y).toBe(true);

    // Minimizing without sending puts the text back where it was before the dock expanded.
    await page.keyboard.press("Escape");
    await expect(panel).toHaveAttribute("data-open", "false");
    await expect.poll(async () => (await lastReply.boundingBox())?.y).toBe(beforeOpen?.y);

    // When scrolled up, the Jump to latest button stays above the dock even when maximized.
    await prompt.fill("/markdown");
    await prompt.press("Enter");
    await expect(page.getByRole("heading", { name: "Components Demo", exact: true })).toBeVisible();
    await page.mouse.move(400, 200);
    await page.mouse.wheel(0, -600);
    const jumpLatest = page.locator(".jump-latest");
    await expect(jumpLatest).toBeVisible();
    await prompt.click();
    await expect(panel).toHaveAttribute("data-open", "true");
    await expect
      .poll(async () => {
        const [jumpBox, panelBox] = await Promise.all([
          jumpLatest.boundingBox(),
          panel.boundingBox(),
        ]);
        return Boolean(jumpBox && panelBox && jumpBox.y + jumpBox.height <= panelBox.y + 0.5);
      })
      .toBe(true);
    await jumpLatest.click();
    await expect(jumpLatest).toBeHidden();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("a queued prompt or a Ctrl+Enter draft steers the running turn", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    const panel = page.locator(".dock-panel");

    await prompt.focus();
    await page.keyboard.type("/forever");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Tick 1.")).toBeVisible();

    // Stop and Send share the same square plate size and horizontal alignment in compact and
    // expanded modes, and compact Send matches Stop's color and opacity.
    const stopButton = page.locator(".composer").getByRole("button", { name: "Stop" });
    const sendButton = page.locator(".send-button");
    const compactStop = await stopButton.boundingBox();
    const compactSend = await sendButton.boundingBox();
    expect(compactStop && compactSend).toBeTruthy();
    if (compactStop && compactSend) {
      expect(Math.abs(compactStop.width - compactSend.width)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(compactStop.height - compactSend.height)).toBeLessThanOrEqual(0.5);
    }
    const [stopStyle, sendStyle] = await Promise.all([
      stopButton.evaluate((el) => {
        const s = getComputedStyle(el);
        return { color: s.color, opacity: s.opacity, backgroundColor: s.backgroundColor };
      }),
      sendButton.evaluate((el) => {
        const s = getComputedStyle(el);
        return { color: s.color, opacity: s.opacity, backgroundColor: s.backgroundColor };
      }),
    ]);
    expect(sendStyle).toEqual(stopStyle);

    // Enter queues while the agent works; clicking the queued pill expands to offer Steer.
    await prompt.focus();
    await page.keyboard.type("queued note");
    await page.keyboard.press("Enter");
    await expect(panel).toHaveAttribute("data-open", "false");
    await page.getByRole("button", { name: /1 queued/ }).click();
    await expect(panel).toHaveAttribute("data-open", "true");
    const expandedStop = await stopButton.boundingBox();
    expect(compactStop && expandedStop).toBeTruthy();
    if (compactStop && expandedStop) {
      expect(Math.abs(compactStop.x - expandedStop.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(compactStop.width - expandedStop.width)).toBeLessThanOrEqual(0.5);
    }

    const queued = page.locator(".queued-prompts");
    await expect(queued).toContainText("queued note");
    await queued.getByRole("button", { name: "Steer" }).click();
    await expect(queued).toHaveCount(0);
    await expect(page.getByText("Steered: queued note")).toBeVisible();

    // Clicking a queued prompt pulls it back into the composer, and clicking the composer's
    // "Steer" button sends the draft straight into the running turn.
    await prompt.focus();
    await page.keyboard.type("edited note");
    await page.keyboard.press("Enter");
    await queued.getByRole("button", { name: "edited note" }).click();
    await expect(queued).toHaveCount(0);
    await expect(prompt).toHaveValue("edited note");
    await page.locator(".composer-actions").getByRole("button", { name: "Steer" }).click();
    await expect(page.getByText("Steered: edited note")).toBeVisible();

    // Ctrl+Enter steers the draft directly; the dock is still open from the Steer click.
    await prompt.focus();
    await page.keyboard.type("direct note");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByText("Steered: direct note")).toBeVisible();
    await expect(page.locator(".steered-mark")).toHaveCount(3);

    // Stop ends the turn that runs until Stop; the dock is still open from the send.
    await expect(panel).toHaveAttribute("data-open", "true");
    await stopButton.click();
    await expect(prompt).toHaveAttribute("placeholder", /Message the agent/);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("Escape minimizes a focused dock first, then stops the running turn", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    const stopButton = page.locator(".composer").getByRole("button", { name: "Stop" });

    await prompt.focus();
    await page.keyboard.type("/forever");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Tick 1.")).toBeVisible();

    // With focus in the composer, Escape only minimizes the dock; the turn keeps running.
    await prompt.focus();
    await page.keyboard.press("Escape");
    await expect(page.locator(".dock-panel")).not.toHaveAttribute("data-open", "true");
    await expect(page.getByText("Tick 2.")).toBeVisible();
    await expect(stopButton).toBeVisible();

    // With nothing focused, Escape stops the turn.
    await page.keyboard.press("Escape");
    await expect(stopButton).toBeHidden();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("reports steer delivery status for agents with steering feedback", async ({ page }) => {
  const { url, child } = await attach(
    [],
    [
      "--steer",
      "steer",
      "--set",
      "agentCapabilities._meta.kiro={}",
      ...ownAgentName("mock-steer-status"),
    ],
  );
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("/until-steered");
    await prompt.press("Enter");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();

    await prompt.fill("kiro note");
    await prompt.press("Control+Enter");
    await expect(page.getByText("Steered: kiro note")).toBeVisible();
    await expect(page.locator(".steered-mark")).toHaveAttribute("data-steer-status", "delivered");
    await expect(page.locator(".steered-mark")).toHaveText("Steered");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("slash commands complete from a popup and /clear starts a new conversation", async ({
  page,
}) => {
  const { url, child } = await attach([], ownAgentName("mock-clear"));
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    // Pick a model other than the agent's default; /clear must keep it.
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();
    await page.getByRole("button", { name: /^Model: Instant/ }).click();
    await page.getByRole("option", { name: "Realistic" }).click();
    await expect(page.getByRole("button", { name: /^Model: Realistic/ })).toBeVisible();
    await prompt.focus();
    await prompt.fill("hello before clear");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (realistic)")).toBeVisible();

    // A bare slash lists the agent's commands and BotDepot's own /clear.
    await prompt.focus();
    await page.keyboard.type("/");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await expect(menu.getByRole("option")).toHaveText([
      /\/help/,
      /\/forever/,
      /\/until-steered/,
      /\/long/,
      /\/tools/,
      /\/permission/,
      /\/elicit/,
      /\/elicit-url/,
      /\/plan/,
      /\/usage/,
      /\/diff/,
      /\/markdown/,
      /\/title/,
      /\/error/,
      /\/crash/,
      /\/clear.*BotDepot/,
    ]);
    await expect(prompt).toHaveAttribute("aria-expanded", "true");

    // Typing filters; Tab completes and shows the command's input hint.
    await page.keyboard.type("lo");
    await expect(menu.getByRole("option")).toHaveText([/\/long/]);
    await page.keyboard.press("Tab");
    await expect(prompt).toHaveValue("/long ");
    await expect(menu).toBeHidden();
    await expect(page.locator(".composer-actions")).toContainText("paragraph count");

    // Escape closes the popup without clearing the draft; arrows move the selection.
    await prompt.fill("/c");
    await expect(menu.getByRole("option")).toHaveText([
      /\/crash/,
      /\/clear/,
      /\/elicit/,
      /\/elicit-url/,
    ]);
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("option", { selected: true })).toContainText("/clear");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(prompt).toHaveValue("/c");

    // Enter runs /clear: the earlier conversation is hidden and a notice confirms it.
    await prompt.fill("/cle");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Started a new conversation/)).toBeVisible();
    const timeline = page.locator(".timeline-scroller");
    await expect(timeline.getByText("hello before clear")).toHaveCount(0);
    await expect(timeline.getByText("Echo (realistic)")).toHaveCount(0);

    // The agent answers in its new session with the model picked before /clear.
    await prompt.focus();
    await expect(page.getByRole("button", { name: /^Model: Realistic/ })).toBeVisible();
    await prompt.fill("after clear");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (realistic)")).toBeVisible();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("@ mentions complete workspace paths and the prompt has readline keys", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const prompt = page.getByRole("combobox", { name: "Prompt" });

    // The mock agent runs in the repository, so `@src/we` lists `src/web/` there.
    await prompt.focus();
    await page.keyboard.type("look at @src/we");
    const menu = page.getByRole("listbox", { name: "Files" });
    await expect(menu.getByRole("option")).toHaveText(["web/"]);
    await page.keyboard.press("Tab");
    await expect(prompt).toHaveValue("look at @src/web/");

    // A directory keeps the menu open for its entries; Enter inserts the only file and a space.
    await page.keyboard.type("chat/compo");
    await expect(menu.getByRole("option")).toHaveText(["composer.tsx"]);
    await page.keyboard.press("Enter");
    await expect(prompt).toHaveValue("look at @src/web/chat/composer.tsx ");
    await expect(menu).toBeHidden();

    // Kill and yank words; move to the line's ends.
    await prompt.fill("hello big world");
    await page.keyboard.press("Control+w");
    await expect(prompt).toHaveValue("hello big ");
    await page.keyboard.press("Control+a");
    await page.keyboard.type(">");
    await page.keyboard.press("Control+e");
    await page.keyboard.press("Control+y");
    await expect(prompt).toHaveValue(">hello big world");
    await page.keyboard.press("Control+u");
    await expect(prompt).toHaveValue("");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("the model, mode, and session settings each have their own picker", async ({ page }) => {
  const { url, child } = await attach([], ownAgentName("mock-pickers"));
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    await page.getByRole("combobox", { name: "Prompt" }).click();

    // The model picker lists the models and the model's effort, not the session settings.
    await page.getByRole("button", { name: /^Model: Instant, Effort: Medium/ }).click();
    const modelMenu = page.getByRole("dialog", { name: "Model" });
    await expect(modelMenu.getByRole("listbox", { name: "Model" }).getByRole("option")).toHaveText([
      "Instant",
      "Realistic",
      "Slow",
    ]);
    await expect(modelMenu.getByRole("option", { name: "Instant" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(modelMenu.getByText("Approve tools")).toHaveCount(0);

    // Opening it moves the keyboard into the list; Enter picks and keeps it open for the effort.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Model: Realistic/ })).toBeVisible();
    const high = modelMenu.getByRole("button", { name: "High" });
    await high.hover();
    await expect(modelMenu.locator(".description-footer")).toHaveText(
      "Think longer before answering",
    );
    await high.click();
    await expect(high).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: /^Model: Realistic, Effort: High/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modelMenu).toBeHidden();

    // The mode list shows the current mode's description and closes on a pick.
    await page.getByRole("button", { name: "Mode: Default" }).click();
    const modeMenu = page.getByRole("dialog", { name: "Mode" });
    await expect(modeMenu.locator(".description-footer")).toHaveText("Answer and run tools");
    await modeMenu.getByRole("option", { name: "Plan" }).click();
    await expect(modeMenu).toBeHidden();
    await expect(page.getByRole("button", { name: "Mode: Plan" })).toBeVisible();

    // Settings that are neither model nor mode have their own composer button.
    await page.getByRole("button", { name: "Session settings" }).click();
    const settings = page.getByRole("dialog", { name: "Session settings" });
    const allow = settings.getByRole("button", { name: "Allow" });
    await allow.click();
    await expect(allow).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Session settings" })).toHaveAttribute(
      "title",
      "Session settings: Approve tools: Allow",
    );
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("arrow keys recall earlier prompts and return to the draft", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    for (const [n, text] of ["first prompt", "second prompt"].entries()) {
      await prompt.focus();
      await prompt.fill(text);
      await prompt.press("Enter");
      await expect(page.getByText("Echo (instant)")).toHaveCount(n + 1);
    }

    // ↑ steps back from the newest prompt and stops at the oldest; ↓ steps forward.
    await prompt.focus();
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("second prompt");
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("first prompt");
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("first prompt");
    await page.keyboard.press("ArrowDown");
    await expect(prompt).toHaveValue("second prompt");
    await page.keyboard.press("ArrowDown");
    await expect(prompt).toHaveValue("");

    // A draft is kept while browsing and comes back past the newest prompt.
    await page.keyboard.type("my draft");
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("second prompt");
    await page.keyboard.press("ArrowDown");
    await expect(prompt).toHaveValue("my draft");

    // In a multi-line draft, ↑ moves the caret until it reaches the first line.
    await prompt.fill("line one\nline two");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("line one\nline two");
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("second prompt");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("hovering a message shows its time, copies it, and rewinds to a reply", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    for (const [n, text] of ["first prompt", "second prompt", "third prompt"].entries()) {
      await prompt.focus();
      await prompt.fill(text);
      await prompt.press("Enter");
      await expect(page.getByText(`Turn ${n + 1} of this conversation.`)).toBeVisible();
    }

    // The row under a prompt shows on hover: its time and Copy, but no Rewind.
    const second = page.locator(".user-message").filter({ hasText: "second prompt" });
    const promptMeta = second.locator(".message-meta");
    await expect(promptMeta).toHaveCSS("opacity", "0");
    await second.hover();
    await expect(promptMeta).toHaveCSS("opacity", "1");
    await expect(promptMeta).toContainText("just now");
    await expect(promptMeta.getByRole("button", { name: "Rewind" })).toHaveCount(0);
    await promptMeta.getByRole("button", { name: "Copy" }).click();
    await expect(promptMeta.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("second prompt");

    // A reply offers Rewind when a later prompt follows it; the newest reply does not.
    const replies = page.locator(".agent-reply");
    await replies.last().hover();
    await expect(replies.last().getByRole("button", { name: "Rewind" })).toHaveCount(0);

    // Rewinding to the first reply asks first, then drops everything after it.
    const first = replies.first();
    await first.hover();
    await first.getByRole("button", { name: "Rewind" }).click();
    await first.getByRole("button", { name: "Rewind to here" }).click();
    await expect(page.locator(".user-message")).toHaveText([/first prompt/]);
    await expect(prompt).toHaveValue("");

    // The agent continues from its forked history, which holds only the first turn.
    await prompt.focus();
    await prompt.fill("next prompt");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();

    // The fork's first prompt has no cursor of its own, yet the same reply rewinds again.
    await first.hover();
    await first.getByRole("button", { name: "Rewind" }).click();
    await first.getByRole("button", { name: "Rewind to here" }).click();
    await expect(page.locator(".user-message")).toHaveText([/first prompt/]);
    await prompt.focus();
    await prompt.fill("another prompt");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("a session renamed from the title bar keeps its name over the agent's titles", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const title = page.locator(".session-title");
    const prompt = page.getByRole("combobox", { name: "Prompt" });

    // Until the user names it, the agent's title shows.
    await prompt.focus();
    await prompt.fill("/title Agent name");
    await prompt.press("Enter");
    await expect(page.getByText('Renamed the session to "Agent name".')).toBeVisible();
    await expect(title).toHaveText("Agent name");

    // Escape cancels; Enter saves.
    await title.click();
    const field = page.getByRole("textbox", { name: "Session name" });
    await field.fill("Discarded");
    await field.press("Escape");
    await expect(title).toHaveText("Agent name");
    await title.click();
    await field.fill("My task");
    await field.press("Enter");
    await expect(title).toHaveText("My task");

    // The agent's later titles no longer replace it.
    await prompt.focus();
    await prompt.fill("/title Another agent name");
    await prompt.press("Enter");
    await expect(page.getByText('Renamed the session to "Another agent name".')).toBeVisible();
    await expect(title).toHaveText("My task");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("a session copied from the drawer starts its agent from a fork", async ({ page }) => {
  const base = await attach(["--title", "Copy base"]);
  const children: ChildProcess[] = [base.child];
  try {
    await page.goto(base.url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    const sendBase = async (text: string, turn: number) => {
      await prompt.focus();
      await prompt.fill(text);
      await prompt.press("Enter");
      await expect(page.getByText(`Turn ${turn} of this conversation.`)).toBeVisible();
    };
    await sendBase("base one", 1);
    const title = page.locator(".session-title");
    const openSessions = () => page.getByRole("button", { name: "Open sessions" }).click();
    const sessionId = () => new URL(page.url()).pathname.split("/").pop() ?? "";
    const baseRow = page
      .locator(".session-row")
      .filter({ hasText: "Copy base" })
      .filter({ hasNotText: "(copy" });

    // Copy after the first turn: the copy is listed under a generated name, and the base stays open.
    await openSessions();
    await baseRow.hover();
    await baseRow.getByRole("button", { name: "Copy session Copy base" }).click();
    await expect(
      page.locator(".session-row").filter({ hasText: "Copy base (copy)" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(title).toHaveText("Copy base");

    // The base moves on after the copy.
    await sendBase("base two", 2);
    await sendBase("base three", 3);

    // Open the copy from the drawer and rename it from the title bar.
    await openSessions();
    await page.locator(".session-row").filter({ hasText: "Copy base (copy)" }).click();
    await expect(title).toHaveText("Copy base (copy)");
    await expect(page.locator(".copied-from")).toContainText("Copied fromCopy base");
    await expect(page.locator(".user-message")).toHaveText([/base one/]);
    await expect(page.locator(".dock-hint")).toContainText("No agent attached yet");
    await title.click();
    const field = page.getByRole("textbox", { name: "Session name" });
    await field.fill("Task A");
    await field.press("Enter");
    await expect(title).toHaveText("Task A");

    // Its first agent forks the base at the second prompt, its state at copy time: one turn.
    const taskA = await attach(["--continue", sessionId()]);
    children.push(taskA.child);
    await expect(
      page.getByText("The agent continues from a fork of the copied conversation."),
    ).toBeVisible();
    await prompt.focus();
    await prompt.fill("task A work");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();

    // Copy the whole base from the drawer. The first copy was renamed, so its name is free again.
    await openSessions();
    await baseRow.hover();
    await baseRow.getByRole("button", { name: "Copy session Copy base" }).click();
    await page.locator(".session-row").filter({ hasText: "Copy base (copy)" }).click();
    await expect(title).toHaveText("Copy base (copy)");
    await expect(page.locator(".user-message")).toHaveCount(3);

    const taskB = await attach(["--continue", sessionId()]);
    children.push(taskB.child);
    await expect(
      page.getByText("The agent continues from a fork of the copied conversation."),
    ).toBeVisible();
    await prompt.focus();
    await prompt.fill("task B work");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 4 of this conversation.")).toBeVisible();
  } finally {
    for (const child of children) if (!child.killed) child.kill("SIGTERM");
  }
});

test("an ended session continues with the agent's earlier conversation and model", async ({
  page,
}) => {
  const agentArgs = ownAgentName("mock-continue");
  const first = await attach([], agentArgs);
  let second: ChildProcess | undefined;
  try {
    await page.goto(first.url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    // Clicking the prompt expands the dock so the model picker is reachable.
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();
    await page.getByRole("button", { name: /^Model: Instant/ }).click();
    await page.getByRole("option", { name: "Realistic" }).click();
    await expect(page.getByRole("button", { name: /^Model: Realistic/ })).toBeVisible();
    await prompt.focus();
    await prompt.fill("first question");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 1 of this conversation.")).toBeVisible();

    // Stopping the agent ends the session; the dock, still open from the send, shows the command
    // that continues it, and the hint offers it once the dock closes.
    first.child.kill("SIGTERM");
    const sessionId = new URL(first.url).pathname.split("/").pop() ?? "";
    await expect(page.locator(".continue-session")).toBeVisible();
    await page.locator(".timeline-scroller").click({ position: { x: 20, y: 20 } });
    await expect(page.locator(".dock-hint")).toContainText("open to continue it");
    await page.locator(".dock-hint").getByText("open to continue it").click();
    await expect(page.locator(".continue-session")).toBeVisible();
    await expect(page.locator(".continue-session")).toContainText(
      `&& botdepot attach --continue ${sessionId} --`,
    );

    // Continuing by id reopens the ACP session in the same BotDepot session and reapplies the model.
    const continued = await attach(["--continue", sessionId], agentArgs);
    second = continued.child;
    expect(continued.url).toBe(first.url);
    await expect(page.getByText("Continued the agent's earlier conversation.")).toBeVisible();
    await expect(page.getByText("first question").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Model: Realistic/ })).toBeVisible();

    await prompt.focus();
    await prompt.fill("second question");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();
    await expect(page.getByText("Echo (realistic)").last()).toBeVisible();
  } finally {
    if (!first.child.killed) first.child.kill("SIGTERM");
    if (second && !second.killed) second.kill("SIGTERM");
  }
});

test("the top bar shows the cost so far beside the context gauge", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("/usage 40");
    await prompt.press("Enter");
    await expect(page.getByText("Context usage is now 40%.")).toBeVisible();
    const cost = page.locator(".cost-chip");
    await expect(cost).toHaveText("0.40 USD");
    await expect(cost).toHaveAttribute("title", "Cost so far: 0.40 USD");
    await expect(page.locator(".context-gauge")).toHaveText("40%");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("turn rail shows at a narrow window, lists prompts, jumps to a turn, and returns", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("hello world");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();
    const toggle = page.getByRole("button", { name: "All prompts" });
    const toggleTop = (await toggle.boundingBox())?.y;
    await prompt.fill("/diff");
    await prompt.press("Enter");
    await expect(page.getByText("File & Diff Demo")).toBeVisible();
    await prompt.fill("/markdown");
    await prompt.press("Enter");
    await expect(page.getByRole("heading", { name: "Components Demo", exact: true })).toBeVisible();

    const rail = page.getByRole("navigation", { name: "Prompts" });
    const rows = rail.getByRole("listitem");

    // The rail sits right of the text, faded out until the pointer is over it.
    await expect(rail).toBeVisible();
    const body = page.locator(".turn-rail-body");
    await page.mouse.move(400, 300);
    await expect(body).toHaveCSS("opacity", "0");
    // New turns grow the rail downwards; it never moves.
    expect((await toggle.boundingBox())?.y).toBe(toggleTop);
    const frame = await page.locator(".timeline-frame").boundingBox();
    const railBox = await rail.boundingBox();
    expect(frame && railBox && railBox.x >= frame.x + frame.width).toBe(true);
    const list = page.locator(".turn-rail-list");
    await expect(list).toBeHidden();
    await page.locator(".turn-rail-track").hover();
    await expect(body).toHaveCSS("opacity", "1");
    await expect(list).toBeHidden();
    await expect(page.locator(".turn-rail-label")).toBeVisible();
    await toggle.click();
    await expect(list).toBeVisible();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText("/diff");
    await expect(rows.nth(1)).toContainText("edits");

    // A row jumps to its prompt and closes the list; Return goes back to the end.
    const scroller = page.locator(".timeline-scroller");
    const atEnd = () =>
      scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 2);
    // Sending kept the timeline at the end while the replies rendered.
    expect(await atEnd()).toBe(true);
    await rows.first().getByRole("button").click();
    await expect(list).toBeHidden();
    const firstPrompt = page.getByRole("article", { name: "Your message" }).first();
    await expect(firstPrompt).toBeInViewport();
    expect(await atEnd()).toBe(false);
    const back = rail.getByRole("button", { name: "Return" });
    await back.click();
    await expect(back).toHaveCount(0);
    await expect.poll(atEnd).toBe(true);
    await expect(page).toHaveURL(url);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("sessions drawer orders by time or directory, folds groups, shows details, and deletes a group", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("hello drawer");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    await page.getByRole("button", { name: "Open sessions" }).click();
    const nav = page.getByRole("navigation", { name: "Sessions" });
    const active = nav.locator('[aria-current="page"]');

    // Recent activity is the default: day groups, and a hover card with the session's details.
    await nav.getByRole("button", { name: "By recent activity" }).click();
    await expect(nav.getByRole("button", { name: /^Today/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await active.hover();
    const card = page.getByRole("tooltip");
    await expect(card).toContainText("hello drawer");
    await expect(card).toContainText("prompt");
    await expect(card).toContainText(repoDirName);

    // By directory: a folder heading that folds and unfolds its sessions.
    await nav.getByRole("button", { name: "By directory" }).click();
    await expect(nav.getByRole("button", { name: "By directory" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const folder = nav.getByRole("button", { name: new RegExp(`^${repoDirName}`) });
    const body = nav
      .locator("section", {
        has: page.getByRole("button", { name: new RegExp(`^${repoDirName}`) }),
      })
      .locator(".session-group-body");
    await folder.click();
    await expect(folder).toHaveAttribute("aria-expanded", "false");
    await expect(body).toHaveAttribute("inert", "");
    await folder.click();
    await expect(body).not.toHaveAttribute("inert", "");

    // Collapse all and Expand all switch every group in the view.
    await nav.getByRole("button", { name: "Collapse all" }).click();
    await expect(folder).toHaveAttribute("aria-expanded", "false");
    await nav.getByRole("button", { name: "Expand all" }).click();
    await expect(folder).toHaveAttribute("aria-expanded", "true");

    // Deleting a group asks first, then removes all its sessions and leaves the deleted page.
    await folder.hover();
    await nav
      .getByRole("button", { name: new RegExp(`^Delete \\d+ sessions in ${repoDirName}$`) })
      .click();
    const confirm = nav.locator(".session-group-confirm");
    await expect(confirm).toContainText("still live");
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(folder).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("directory view lists sessions alphabetically and keeps the order while they work", async ({
  page,
}) => {
  const zulu = await attach(["--title", "Zulu task"]);
  const alpha = await attach(["--title", "Alpha task"]);
  try {
    await page.goto(zulu.url);
    await expect(page.locator(".session-title")).toHaveText("Zulu task");

    // Activity in the session that sorts last must not move it.
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("keep working");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    await page.getByRole("button", { name: "Open sessions" }).click();
    const nav = page.getByRole("navigation", { name: "Sessions" });
    await nav.getByRole("button", { name: "By directory" }).click();
    const section = nav.locator("section", {
      has: page.getByRole("button", { name: new RegExp(`^${repoDirName}`) }),
    });
    const titles = section.locator(".session-row");
    await expect(titles).toHaveCount(2);
    await expect(titles.nth(0)).toContainText("Alpha task");
    await expect(titles.nth(1)).toContainText("Zulu task");
  } finally {
    if (!zulu.child.killed) zulu.child.kill("SIGTERM");
    if (!alpha.child.killed) alpha.child.kill("SIGTERM");
  }
});

test("steering reaches the running turn by every steering route", async () => {
  // The default advertises `_meta.steering`; the other two send the shape an AgentProfile matches.
  const agents = [
    [],
    ["--steer", "steer", "--set", "agentCapabilities._meta.kiro={}"],
    ["--steer", "prompt", "--set", "agentCapabilities._meta.antigravity.systemPrompt.append=true"],
  ];
  for (const agentArgs of agents) {
    const { sessionId, child } = await attach([], agentArgs);
    const ui = await UiClient.connect(sessionId, testConfigDir);
    try {
      await ui.waitForStatus("idle");
      ui.prompt("/until-steered");
      await ui.waitForText("Waiting for a steer.");
      ui.prompt("change course", true);
      await ui.waitForText("Steered: **change course**");
      await ui.waitForText("Done after the steer.");
      await ui.waitForStatus("idle");
    } finally {
      ui.close();
      if (!child.killed) child.kill("SIGTERM");
    }
  }
});

test("an agent that cannot steer queues the message until the turn ends", async () => {
  const { sessionId, child } = await attach([], ["--steer", "none"]);
  const ui = await UiClient.connect(sessionId, testConfigDir);
  try {
    await ui.waitForStatus("idle");
    ui.prompt("/until-steered");
    await ui.waitForText("Waiting for a steer.");
    ui.prompt("change course", true);
    await ui.waitFor((v) => v.queued === 1, "the queued message");
    ui.send({ type: "prompt.cancel", sessionId });
    await ui.waitForText("You said: **change course**");
  } finally {
    ui.close();
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("terminating an attached agent from the drawer ends it and keeps the session", async ({
  page,
}) => {
  const { url, child } = await attach(["--title", "Terminate me"]);
  try {
    await page.goto(url);
    await expect(page.getByPlaceholder(/Message the agent/i)).toBeVisible();
    const exited = new Promise((resolve) => child.once("exit", resolve));

    await page.getByRole("button", { name: "Open sessions" }).click();
    const row = page.locator(".session-row", { hasText: "Terminate me" });
    await row.hover();
    await expect(row.getByRole("button", { name: "Delete session Terminate me" })).toHaveCount(0);
    await row.getByRole("button", { name: "Terminate agent of Terminate me" }).click();
    await expect(page.getByText("The agent was terminated.")).toBeVisible();
    await exited;
    await expect(row).toBeVisible();
    await row.hover();
    await expect(row.getByRole("button", { name: "Terminate agent of Terminate me" })).toHaveCount(
      0,
    );
    await expect(row.getByRole("button", { name: "Delete session Terminate me" })).toBeVisible();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("terminating an attached agent from the start screen ends it and keeps the session", async ({
  page,
}) => {
  const { url, child } = await attach(["--title", "Terminate from home"]);
  try {
    await page.goto(new URL("/", url).toString());
    const item = page.locator(".recent-session-item", { hasText: "Terminate from home" });
    await expect(item).toBeVisible();
    const exited = new Promise((resolve) => child.once("exit", resolve));

    const terminateBtn = item.getByRole("button", {
      name: "Terminate agent of Terminate from home",
    });
    await expect(terminateBtn).toBeVisible();
    await terminateBtn.click();
    await exited;
    await expect(item).toContainText("ended");
    await expect(terminateBtn).toHaveCount(0);
    await expect(
      item.getByRole("button", { name: "Attach from terminal to continue" }),
    ).toBeDisabled();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("deleting a session from the start screen confirms in place and removes it", async ({
  page,
}) => {
  const { url, child } = await attach(["--title", "Delete from home"]);
  try {
    await page.goto(new URL("/", url).toString());
    const item = page.locator(".recent-session-item", { hasText: "Delete from home" });
    await expect(item).toBeVisible();

    const terminateBtn = item.getByRole("button", {
      name: "Terminate agent of Delete from home",
    });
    const deleteBtn = item.getByRole("button", { name: "Delete session Delete from home" });
    await expect(terminateBtn).toBeVisible();
    await expect(deleteBtn).toHaveCount(0);

    const exited = new Promise((resolve) => child.once("exit", resolve));
    await terminateBtn.click();
    await exited;
    await expect(terminateBtn).toHaveCount(0);
    await expect(deleteBtn).toBeVisible();
    await deleteBtn.click();

    const confirm = page.locator(".session-confirm", { hasText: "Delete “Delete from home”?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(item).toBeVisible();

    await deleteBtn.click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(item).toHaveCount(0);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("the title bar names the agent by the title it sends, not its package name", async ({
  page,
}) => {
  const { url, child } = await attach(
    [],
    ["--set", 'agentInfo.name="@acme/agent-acp"', "--set", 'agentInfo.title="Acme Agent"'],
  );
  try {
    await page.goto(url);
    await expect(page.getByText("Acme Agent").first()).toBeVisible();
    await expect(page.getByText("@acme/agent-acp")).toHaveCount(0);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("attaches images and documents via file picker and sends them to the agent", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();

    const fileInput = page.locator('.composer input[type="file"]');
    const png1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await fileInput.setInputFiles([
      { name: "shot.png", mimeType: "image/png", buffer: png1x1 },
      { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\n") },
      { name: "spec.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") },
    ]);

    const previews = page.locator(".composer-attachments");
    await expect(previews.locator('img[alt="shot.png"]')).toBeVisible();
    await expect(previews.getByText("notes.md")).toBeVisible();
    await expect(previews.getByText("spec.pdf")).toBeVisible();

    await prompt.fill("Analyze these");
    await prompt.press("Enter");

    await expect(previews).toHaveCount(0);
    const userAttachments = page.locator(".user-attachments");
    await expect(userAttachments.locator('img[alt="shot.png"]')).toBeVisible();
    await expect(userAttachments.getByRole("link", { name: "notes.md" })).toBeVisible();
    await expect(userAttachments.getByRole("link", { name: "spec.pdf" })).toBeVisible();

    // Mock agent echoes the ACP content block kinds it received.
    const reply = page.locator(".agent-reply");
    await expect(reply).toContainText("[image:image/png]");
    await expect(reply).toContainText("[resource:text/markdown:text]");
    await expect(reply).toContainText("[resource:application/pdf:blob]");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("quitting an attached agent from the top bar turns into delete for the stopped session", async ({
  page,
}) => {
  const { url, child } = await attach(["--title", "Quit from top bar"]);
  try {
    await page.goto(url);
    const header = page.locator("header.masthead");
    await expect(header.getByRole("button", { name: "Quit agent" })).toBeVisible();

    await header.getByRole("button", { name: "Quit agent" }).click();
    await expect(header.getByRole("button", { name: "Cancel" })).toBeVisible();
    await header.getByRole("button", { name: "Cancel" }).click();
    await expect(header.getByRole("button", { name: "Quit agent" })).toBeVisible();

    const exited = new Promise((resolve) => child.once("exit", resolve));
    await header.getByRole("button", { name: "Quit agent" }).click();
    await header.getByRole("button", { name: "Quit", exact: true }).click();
    await expect(page.getByText("The agent was terminated.")).toBeVisible();
    await exited;
    await expect(header.getByRole("button", { name: "Quit agent" })).toHaveCount(0);

    // Once stopped, the top-bar control becomes Delete with inline confirmation.
    const deleteBtn = header.getByRole("button", { name: "Delete session" });
    await expect(deleteBtn).toBeVisible();
    await deleteBtn.click();
    await header.getByRole("button", { name: "Cancel" }).click();
    await expect(deleteBtn).toBeVisible();

    await deleteBtn.click();
    await header.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Quit from top bar")).toHaveCount(0);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("pinning a default model applies to new sessions without auto-saving unpinned picks", async ({
  page,
}) => {
  const agentFlags = ["--set", 'agentInfo.name="pin-default-test-agent"'];
  const first = await attach(["--title", "Pin first"], agentFlags);
  let second: Awaited<ReturnType<typeof attach>> | undefined;
  try {
    await page.goto(first.url);
    await page.getByRole("combobox", { name: "Prompt" }).click();

    // Pin Realistic as the default, then switch this session to Slow without pinning it.
    await page.locator(".model-trigger").click();
    const menu = page.locator(".model-menu");
    await menu.getByRole("button", { name: "Pin Realistic as default" }).click();
    await expect(menu.getByRole("button", { name: "Unpin Realistic as default" })).toBeVisible();
    await menu.getByRole("option", { name: /Slow/ }).click();

    // A new session of the same agent should start on the pinned default (Realistic), not Slow.
    second = await attach(["--title", "Pin second"], agentFlags);
    await page.goto(second.url);
    await page.getByRole("combobox", { name: "Prompt" }).click();
    await expect(page.locator(".model-trigger")).toContainText("Realistic");
  } finally {
    if (!first.child.killed) first.child.kill("SIGTERM");
    if (second && !second.child.killed) second.child.kill("SIGTERM");
  }
});

test("composer continues and exits bullet and numbered lists on Shift+Enter", async ({ page }) => {
  const { url, child } = await attach(["--title", "List composer"]);
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();

    // Bullet list: Shift+Enter continues with `- `, and a second Shift+Enter on an empty item exits.
    await prompt.pressSequentially("- first");
    await prompt.press("Shift+Enter");
    await prompt.pressSequentially("second");
    await prompt.press("Shift+Enter");
    await expect(prompt).toHaveValue("- first\n- second\n- ");
    await prompt.press("Shift+Enter");
    await expect(prompt).toHaveValue("- first\n- second\n");

    // Numbered list: Shift+Enter increments the number, and Enter sends the full draft.
    await prompt.pressSequentially("1. alpha");
    await prompt.press("Shift+Enter");
    await prompt.pressSequentially("beta");
    await expect(prompt).toHaveValue("- first\n- second\n1. alpha\n2. beta");

    await prompt.press("Enter");
    await expect(prompt).toHaveValue("");
    await expect(page.locator(".user-message")).toContainText(
      "- first\n- second\n1. alpha\n2. beta",
    );
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    // Pasting HTML lists (e.g. from MS Teams) converts them into Markdown instead of a text blob.
    await prompt.evaluate((el) => {
      const data = new DataTransfer();
      data.setData(
        "text/html",
        "<p>Agenda:</p><ul><li><div><span>Item A</span></div></li><li><div><span>Item B</span></div></li></ul><ol><li>Step 1</li><li>Step 2</li></ol>",
      );
      data.setData("text/plain", "Agenda:Item AItem BStep 1Step 2");
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await expect(prompt).toHaveValue("Agenda:\n\n- Item A\n- Item B\n\n1. Step 1\n2. Step 2");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("browser back and forward switch sessions, close overlays, and skip deleted sessions", async ({
  page,
}) => {
  const first = await attach(["--title", "History alpha"]);
  const second = await attach(["--title", "History beta"]);
  try {
    await page.goto(first.url);
    await expect(page.locator(".session-title")).toHaveText("History alpha");

    // Open the second session from the drawer so both are in browser history.
    await page.getByRole("button", { name: "Open sessions" }).click();
    await page
      .getByRole("navigation", { name: "Sessions" })
      .getByRole("button", { name: /History beta/ })
      .click();
    await expect(page.locator(".session-title")).toHaveText("History beta");

    // Open both the file viewer and the sessions drawer on the second session.
    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("/diff");
    await composer.press("Enter");
    await page.getByRole("link", { name: "DESIGN.md" }).click();
    const fileDrawer = page.getByRole("complementary", { name: /File viewer: docs\/DESIGN\.md/i });
    await expect(fileDrawer).toBeVisible();
    await page.getByRole("button", { name: "Open sessions" }).click();
    const sessionsNav = page.getByRole("navigation", { name: "Sessions" });
    await expect(sessionsNav).toBeVisible();

    // Browser Back returns to the first session and closes both overlays.
    await page.goBack();
    await expect(page.locator(".session-title")).toHaveText("History alpha");
    await expect(fileDrawer).toBeHidden();
    await expect(sessionsNav).toBeHidden();

    // Browser Forward returns to the second session.
    await page.goForward();
    await expect(page.locator(".session-title")).toHaveText("History beta");

    // Ending and deleting the active session replaces its history entry with `/`.
    second.child.kill("SIGTERM");
    await expect(page.getByText(/Session ended/)).toBeVisible();
    await page.getByRole("button", { name: "Open sessions" }).click();
    const row = sessionsNav.locator(".session-row", { hasText: "History beta" });
    await row.hover();
    await row.getByRole("button", { name: "Delete session History beta" }).click();
    await sessionsNav.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);

    // Back from `/` goes straight to the first session rather than a deleted-session error.
    await page.goBack();
    await expect(page.locator(".session-title")).toHaveText("History alpha");
    await expect(page.getByRole("heading", { name: "Session not found" })).toBeHidden();
  } finally {
    if (!first.child.killed) first.child.kill("SIGTERM");
    if (!second.child.killed) second.child.kill("SIGTERM");
  }
});

test("quotes selected reply text into the composer and sends it as addressed context", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("alpha bravo charlie");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").first()).toContainText("alpha bravo charlie");

    // Select text inside the agent reply to reveal the floating Quote pill.
    await page.evaluate(() => {
      const reply = document.querySelector(".agent-reply");
      if (!reply) throw new Error("missing agent reply");
      const walker = document.createTreeWalker(reply, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const idx = (node.nodeValue ?? "").indexOf("bravo");
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + "bravo".length);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          document.dispatchEvent(new Event("selectionchange"));
          return;
        }
      }
      throw new Error("text not found");
    });

    const quotePill = page.locator(".quote-pill");
    await expect(quotePill).toBeVisible();
    await quotePill.click();

    // Attaching a quote expands the dock, shows the chip in the composer, and keeps the dock open.
    await expect(page.locator(".dock-panel")).toHaveAttribute("data-open", "true");
    await expect(page.locator(".composer-references")).toContainText("“bravo”");

    await composer.fill("what is this?");
    await composer.press("Enter");

    // Composer chips clear, the sent user bubble shows the chip, and the agent echoes the formatted quote.
    await expect(page.locator(".composer-references")).toBeHidden();
    const lastUser = page.locator(".user-message").last();
    await expect(lastUser.locator(".reference-chips")).toContainText("“bravo”");
    await expect(lastUser).toContainText("what is this?");
    await expect(page.locator(".agent-reply").last()).toContainText("[Quoted from earlier reply]");
    await expect(page.locator(".agent-reply").last()).toContainText("bravo");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("keeps composer drafts per session across switches and reloads", async ({ page }) => {
  const first = await attach(["--title", "Draft alpha"]);
  const second = await attach(["--title", "Draft beta"]);
  try {
    await page.goto(first.url);
    await expect(page.locator(".session-title")).toHaveText("Draft alpha");

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("unfinished alpha prompt");

    // Switch to the second session via the sessions drawer; its composer starts empty.
    await page.getByRole("button", { name: "Open sessions" }).click();
    const sessionsNav = page.getByRole("navigation", { name: "Sessions" });
    await sessionsNav.getByRole("button", { name: /Draft beta/ }).click();
    await expect(page.locator(".session-title")).toHaveText("Draft beta");
    await expect(prompt).toHaveValue("");

    // Write a different draft in the second session, then switch back to the first.
    await prompt.fill("unfinished beta prompt");
    await page.getByRole("button", { name: "Open sessions" }).click();
    await sessionsNav.getByRole("button", { name: /Draft alpha/ }).click();
    await expect(page.locator(".session-title")).toHaveText("Draft alpha");
    await expect(prompt).toHaveValue("unfinished alpha prompt");

    // Sending clears the first session's draft without affecting the second.
    await prompt.press("Enter");
    await expect(page.locator(".agent-reply").first()).toContainText("unfinished alpha prompt");
    await expect(prompt).toHaveValue("");

    // Returning to the second session restores its draft, and reloading keeps it too.
    await page.getByRole("button", { name: "Open sessions" }).click();
    await sessionsNav.getByRole("button", { name: /Draft beta/ }).click();
    await expect(page.locator(".session-title")).toHaveText("Draft beta");
    await expect(prompt).toHaveValue("unfinished beta prompt");

    await page.reload();
    await expect(page.locator(".session-title")).toHaveText("Draft beta");
    await expect(prompt).toHaveValue("unfinished beta prompt");
  } finally {
    if (!first.child.killed) first.child.kill("SIGTERM");
    if (!second.child.killed) second.child.kill("SIGTERM");
  }
});

test("renders ACP elicitation form and URL cards and sends responses", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("/elicit");
    await composer.press("Enter");

    const form = page.getByRole("form", { name: "Deployment options" });
    await expect(form).toBeVisible();
    await expect(form).toContainText("Choose how to configure the deployment.");

    // Submitting without required fields shows validation errors and focuses the first invalid field.
    await form.getByRole("button", { name: "Submit" }).click();
    await expect(form.getByText("Required").first()).toBeVisible();
    await expect(form.getByLabel(/Service name/)).toBeFocused();

    // Fill text, single-select radio, multi-select checkbox, integer, and boolean fields.
    await form.getByLabel(/Service name/).fill("billing");
    await form.getByLabel(/EU North/).check();
    await form.getByLabel("Tracing").check();
    await form.getByLabel(/Replicas/).fill("4");
    await form.getByLabel(/Dry run/).check();
    await form.getByRole("button", { name: "Submit" }).click();

    await expect(form).toBeHidden();
    await expect(page.locator(".agent-reply").last()).toContainText(
      '{"action":"accept","content":{"service":"billing","region":"eu-north","features":["tracing"],"replicas":4,"dryRun":true}}',
    );

    // Trigger another form elicitation and decline it.
    await composer.fill("/elicit");
    await composer.press("Enter");
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Decline" }).click();
    await expect(form).toBeHidden();
    await expect(page.locator(".agent-reply").last()).toContainText('{"action":"decline"}');

    // Trigger a URL elicitation, verify the safe link, and accept it.
    await composer.fill("/elicit-url");
    await composer.press("Enter");
    const urlCard = page.getByRole("region", { name: "Input requested" });
    await expect(urlCard).toBeVisible();
    const link = urlCard.getByRole("link", { name: "https://example.com/verify" });
    await expect(link).toHaveAttribute("href", "https://example.com/verify");
    await urlCard.getByRole("button", { name: "Continue" }).click();
    await expect(urlCard).toBeHidden();
    await expect(page.locator(".agent-reply").last()).toContainText('{"action":"accept"}');
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("#ui:<spot> links preview on hover without opening chrome and flash/reveal on click", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("Inspect [the Dock](#ui:dock) and [Sessions drawer](#ui:sessions-drawer).");
    await prompt.press("Enter");

    const reply = page.locator(".agent-reply").last();
    const dockLink = reply.getByRole("link", { name: "the Dock" });
    const drawerLink = reply.getByRole("link", { name: "Sessions drawer" });
    await expect(dockLink).toBeVisible();

    // Collapse the dock by clicking the timeline.
    await page.locator(".timeline-scroller").click({ position: { x: 20, y: 20 } });
    await expect(page.locator(".dock-panel")).toHaveAttribute("data-open", "false");

    // Hovering #ui:dock previews the spotlight ring without expanding the dock.
    await dockLink.hover();
    const ring = page.locator(".ui-spotlight-ring");
    await expect(ring).toBeVisible();
    await expect(ring).toHaveAttribute("data-ui-spotlight", "dock");
    await expect(ring).toHaveAttribute("data-spotlight-mode", "preview");
    await expect(page.locator(".dock-panel")).toHaveAttribute("data-open", "false");

    // Clicking #ui:dock expands the dock and flashes the spotlight ring.
    await dockLink.click();
    await expect(page.locator(".dock-panel")).toHaveAttribute("data-open", "true");
    await expect(ring).toHaveAttribute("data-ui-spotlight", "dock");
    await expect(ring).toHaveAttribute("data-spotlight-mode", "flash");

    // Clicking #ui:sessions-drawer opens the sessions drawer and flashes it.
    await drawerLink.click();
    await expect(page.getByRole("navigation", { name: "Sessions" })).toBeVisible();
    await expect(ring).toHaveAttribute("data-ui-spotlight", "sessions-drawer");
    await expect(ring).toHaveAttribute("data-spotlight-mode", "flash");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("small wheel steps up while a reply streams unpin the timeline", async ({ page }) => {
  test.setTimeout(90_000);
  const { url, child } = await attach([], ownAgentName("mock-scroll"));
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();
    await page.getByRole("button", { name: /^Model: Instant/ }).click();
    await page.getByRole("option", { name: "Realistic" }).click();
    await page.keyboard.press("Escape");
    await prompt.focus();
    await prompt.fill("/long 400");
    await prompt.press("Enter");

    const scroller = page.locator(".timeline-scroller");
    const fromEnd = () =>
      scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    await expect(page.getByText("Paragraph 20 of 400.")).toBeVisible({ timeout: 30_000 });
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 1.5)).toBe(true);

    // Trackpad-sized steps, each smaller than the pin threshold, while chunks keep arriving.
    await page.mouse.move(400, 300);
    for (let i = 0; i < 6; i += 1) {
      await page.mouse.wheel(0, -10);
      await page.waitForTimeout(50);
    }
    await expect(page.locator(".jump-latest")).toBeVisible();
    const parked = await scroller.evaluate((el) => el.scrollTop);
    // Two more paragraphs stream in; the reader stays where they stopped.
    const shown = await page.getByText(/Paragraph \d+ of 400\./).count();
    await expect
      .poll(() => page.getByText(/Paragraph \d+ of 400\./).count())
      .toBeGreaterThan(shown + 1);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(parked);
    expect(await fromEnd()).toBeGreaterThan(48);

    // Scrolling back down to the end follows the stream again.
    await page.locator(".jump-latest").click();
    await expect.poll(fromEnd).toBeLessThan(2);
    await expect(page.locator(".jump-latest")).toBeHidden();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});
