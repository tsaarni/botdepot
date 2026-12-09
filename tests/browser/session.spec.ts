/** End-to-end browser tests of core session flows against the mock agent: replies, permissions, steering, slash commands, pickers, continuing, the drawer, elicitation, and attachments. */
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { attachMockAgent } from "../mock-agent/presets.ts";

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

/**
 * Mock agent flags that give it its own agent name, for a test that picks config values: they are
 * remembered per agent name, and later tests expect the mock's defaults.
 */
function ownAgentName(name: string): string[] {
  return ["--set", `agentInfo.name="${name}"`, "--set", 'agentInfo.title="Mock Agent"'];
}

/** Run `botdepot attach` with the mock agent; `attachArgs` go before `--`, `agentArgs` after the agent command. */
function attach(attachArgs: string[] = [], agentArgs: string[] = []) {
  return attachMockAgent({ configDir: testConfigDir, attachArgs, agentArgs });
}

test("streams mock replies, folds work trace, and handles permissions", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { url, child } = await attach();
  try {
    await page.goto(url);

    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const composer = page.getByPlaceholder(/Message the agent/i);
    // Typing and pasting on the page write in the prompt; after a click on the page, Backspace
    // still edits the draft and Enter sends it.
    await page.keyboard.type("hello");
    await expect(composer).toHaveValue("hello");
    const pageSpot = page.locator(".timeline-scroller");
    await pageSpot.click({ position: { x: 4, y: 4 } });
    await page.evaluate(() => navigator.clipboard.writeText(" worldx"));
    await page.keyboard.press("ControlOrMeta+V");
    await expect(composer).toHaveValue("hello worldx");
    await pageSpot.click({ position: { x: 4, y: 4 } });
    await expect(composer).not.toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(composer).toHaveValue("hello world");
    await page.keyboard.press("Enter");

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
    const permission = page.getByRole("region", { name: "Run a command?" });
    await expect(permission).toContainText("echo hello");
    await permission.getByRole("button", { name: "Allow once" }).click();
    await expect(permission).toBeHidden();
    await expect(page.getByText(/Permission outcome/)).toBeVisible();

    // Trigger file excerpt, prose file link, and rich diff tool_call card.
    await composer.fill("/diff");
    await composer.press("Enter");
    await expect(page.getByText("File & Diff Demo")).toBeVisible();
    await expect(page.getByText("Package header")).toBeVisible();

    // Expand the turn's folded tool call and verify the inline diff renders.
    await page
      .getByRole("button", { name: "Update package version package.json:3", exact: true })
      .click();
    await page.getByRole("button", { name: /Update package version.*completed/i }).click();
    await expect(page.getByText("+1", { exact: true })).toBeVisible();
    await expect(page.getByText("-1", { exact: true })).toBeVisible();

    // Click the prose link to AGENTS.md to open the right-side FileDrawer.
    await page.getByRole("link", { name: "AGENTS.md" }).click();
    const drawer = page.getByRole("complementary", { name: /File viewer: AGENTS\.md/i });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Preview" }).click();
    await expect(drawer.getByRole("heading", { name: "AGENTS.md" })).toBeVisible();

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

    // The tab keeps where the reader was: a reload returns to the first prompt, not the end.
    const firstPrompt = page.locator(".user-message").first();
    await pageSpot.hover();
    await page.mouse.wheel(0, -100_000);
    await expect(firstPrompt).toBeInViewport();
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem("botdepot:views") ?? ""))
      .toContain('"scroll"');
    await page.reload();
    await expect(page.getByText("Components Demo").first()).toBeAttached();
    await expect(firstPrompt).toBeInViewport();
    await expect(page.getByRole("button", { name: /Jump to latest/i })).toBeVisible();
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

    // A first Escape in the prompt only moves focus out of the dock; a second stops the turn that
    // runs until Stop. Neither minimizes the dock.
    await expect(panel).toHaveAttribute("data-open", "true");
    await prompt.press("Escape");
    await expect(prompt).not.toBeFocused();
    await expect(stopButton).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveAttribute("placeholder", /Message the agent/);
    await expect(panel).toHaveAttribute("data-open", "true");
    // Stopping returns focus to the prompt, where ↑ recalls the last prompt sent.
    await expect(prompt).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(prompt).toHaveValue("direct note");
    await prompt.fill("");

    // A click on the page leaves the dock open; its Minimize button closes it.
    await page.locator(".timeline-scroller").click({ position: { x: 4, y: 4 } });
    await expect(panel).toHaveAttribute("data-open", "true");
    await page.getByRole("button", { name: /^Minimize/ }).click();
    await expect(panel).toHaveAttribute("data-open", "false");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("slash commands complete from a popup, /clear starts a new conversation, and Edit replaces a prompt", async ({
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
      /\/invite.*BotDepot/,
      /\/uninvite.*BotDepot/,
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

    // Edit loads a sent prompt into the composer; sending it replaces that prompt and its reply,
    // then brings back the draft it set aside.
    await page.getByRole("button", { name: /^Model: Realistic/ }).click();
    await page.getByRole("option", { name: "Instant" }).click();
    await prompt.fill("to edit");
    await prompt.press("Enter");
    await expect(timeline.getByText("Turn 2 of this conversation.")).toBeVisible();
    await prompt.fill("unsent draft");
    const sent = timeline.locator(".user-message", { hasText: "to edit" });
    await sent.hover();
    await sent.getByRole("button", { name: "Edit in the composer" }).click();
    await expect(prompt).toHaveValue("to edit");
    await expect(page.locator(".composer-editing")).toBeVisible();
    await prompt.fill("edited");
    await prompt.press("Enter");
    await expect(timeline.getByText("You said: edited")).toBeVisible();
    await expect(timeline.getByText("Turn 2 of this conversation.")).toBeVisible();
    await expect(timeline.getByText("to edit")).toHaveCount(0);
    await expect(prompt).toHaveValue("unsent draft");
    await expect(page.locator(".composer-editing")).toBeHidden();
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

    // Stopping the agent ends the session; an attached agent cannot be launched from here, so the
    // card in the composer's place shows the command that continues it.
    first.child.kill("SIGTERM");
    const sessionId = new URL(first.url).pathname.split("/").pop() ?? "";
    const card = page.getByRole("region", { name: "Session ended" });
    await expect(card).toContainText(`attach --continue ${sessionId} --`);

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
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("still live");
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(folder).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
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

test("renders ACP elicitation form and URL cards and sends responses", async ({ page }) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.fill("/elicit");
    await composer.press("Enter");

    const form = page.getByRole("region", { name: "Choose how to configure the deployment." });
    await expect(form).toBeVisible();

    // Answering without required fields shows validation errors and focuses the first invalid field.
    await form.getByRole("button", { name: "Answer" }).click();
    await expect(form.getByText("Required").first()).toBeVisible();
    await expect(form.getByLabel(/Service name/)).toBeFocused();

    // Fill text, single-select radio, multi-select checkbox, integer, and boolean fields.
    await form.getByLabel(/Service name/).fill("billing");
    await form.getByLabel("Region").selectOption("eu-north");
    await form.getByLabel("Tracing").check();
    await form.getByLabel(/Replicas/).fill("4");
    await form.getByLabel(/Dry run/).check();
    await form.getByRole("button", { name: "Answer" }).click();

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
    const urlCard = page.getByRole("region", { name: "Open the verification page to continue." });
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

test("group chat: /invite, @guest routing, Quote chips, send_message, and /uninvite", async ({
  page,
}) => {
  const coder = await attach(["--title", "Coder"]);
  const reviewer = await attach(
    ["--title", "Reviewer"],
    ["--set", 'agentInfo.name="mock-reviewer"', "--set", 'agentInfo.title="Reviewer Agent"'],
  );
  const reviewerId = reviewer.url.split("/s/")[1];
  const serverCfg = JSON.parse(readFileSync(path.join(testConfigDir, "server.json"), "utf8")) as {
    url: string;
    token: string;
  };

  async function callSendMessage(
    fromSessionId: string,
    payload: { to: string; message: string; session_id?: string },
  ) {
    const res = await fetch(`${serverCfg.url}/api/tools/send_message`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serverCfg.token}`,
        "Content-Type": "application/json",
        "X-Botdepot-Session": fromSessionId,
      },
      body: JSON.stringify(payload),
    });
    expect(res.ok).toBe(true);
    return (await res.json()) as { text: string; isError?: boolean };
  }

  try {
    await page.goto(coder.url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    // Invite Reviewer via /invite completion popup.
    const composer = page.getByPlaceholder(/Message the agent/i);
    await composer.click();
    await composer.fill("/invite ");
    await expect(page.getByRole("option", { name: /Reviewer/ })).toBeVisible();
    await composer.press("Enter");
    // The popup offers the session by its name, which is its title in @ form.
    await expect(composer).toHaveValue("/invite @reviewer ");
    await composer.press("Enter");
    await expect(page.getByText(/Invited @reviewer \(Reviewer Agent\)/)).toBeVisible();
    // In a team chat the name stays fixed: the title shows a lock instead of renaming.
    await expect(page.getByRole("button", { name: "Coder" })).toHaveCount(0);
    await expect(page.locator(".session-title")).toHaveAttribute("title", /@coder in a team chat/);
    await expect(page.locator(".header-guests")).toContainText(/Team ·\s*@reviewer/);

    // Plain prompt goes only to Coder.
    await composer.fill("Hello coder");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Hello coder");
    // In a team, the session's own reply sits in a run headed by its name.
    await expect(page.locator(".team-run").last().locator(".run-header")).toContainText("@coder");

    // Click Quote on Coder's reply, then address @reviewer.
    const coderReply = page.locator(".agent-reply").last();
    await coderReply.hover();
    await coderReply.getByRole("button", { name: "Quote" }).click();
    await expect(page.locator(".composer-references")).toContainText("@coder's reply");
    await composer.fill("@reviewer Check edge cases");
    await expect(page.locator(".composer-route-hint")).toContainText(
      /To\s*@reviewer · Reviewer Agent/,
    );
    await composer.press("Enter");

    // Reviewer replies to user via send_message(to="user") without waking Coder.
    const toUser = await callSendMessage(reviewerId, {
      to: "user",
      message: "Found two edge cases.",
    });
    expect(toUser.isError).toBeUndefined();
    // A note to the user: @reviewer's run, with no recipient chip.
    const note = page.locator(".team-run").last();
    await expect(note.locator(".run-header")).toContainText("@reviewer");
    await expect(note.locator(".message-to")).toHaveCount(0);
    // A peer agent's message sits in a bubble, its header naming who it went to.
    await expect(note.locator(".peer-bubble")).toContainText("Found two edge cases.");
    await expect(note.locator(".run-header")).toContainText(/→ (you|@\S+)/);
    await expect(page.locator(".agent-reply").last()).toContainText("Found two edge cases.");

    // Open Reviewer's own session: sees forwarded prompt with From session, and private chat stays isolated.
    // The @reviewer mention in the sent prompt opens the guest's own session.
    await page.locator(".user-message").getByRole("button", { name: "@reviewer" }).last().click();
    await expect(page).toHaveURL(reviewer.url);
    await expect(page.locator(".header-guests")).toContainText(/Guest in\s*@coder/);
    // The relayed prompt is the user's message in a run, from @coder, addressed to @reviewer.
    const relayed = page.locator(".team-run:has(.relayed-prompt)");
    await expect(relayed.locator(".run-header")).toContainText(/via\s*@coder/);
    await expect(relayed.locator(".message-to")).toContainText("@reviewer");
    await expect(relayed.locator(".relayed-prompt")).toContainText("Check edge cases");
    // Its send_message to the user shows as a step in its own timeline.
    await expect(page.locator(".sent-step")).toContainText(/Answered\s*@\S+ in\s*@coder's chat/);
    await expect(page.locator(".agent-reply").first()).toContainText("Check edge cases");
    await composer.fill("Private side question");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Private side question");

    // Back in Coder: private side chat is absent; Quote @reviewer's reply back to Coder.
    await page.goto(coder.url);
    await expect(page.locator(".timeline-frame")).not.toContainText("Private side question");
    const guestReply = page.locator(".agent-reply").last();
    await guestReply.hover();
    await guestReply.getByRole("button", { name: "Quote" }).click();
    await expect(page.locator(".composer-references")).toContainText("@reviewer's reply");
    await composer.fill("Fix both issues");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Fix both issues");

    // Direct agent-to-agent send_message wakes Coder and records the guest message.
    const toCoder = await callSendMessage(reviewerId, {
      to: "@coder",
      message: "Direct ping to coder",
    });
    expect(toCoder.isError).toBeUndefined();
    // A message that wakes Coder sits in @reviewer's run.
    await expect(page.locator(".team-run:has(.incoming-message) .run-header").last()).toContainText(
      "@reviewer",
    );
    // The bubble does not name this session: no chip, and no route in the header.
    await expect(page.locator(".incoming-message .message-to")).toHaveCount(0);
    await expect(page.locator(".incoming-message").last()).toContainText("Direct ping to coder");
    await expect(page.locator(".agent-reply").last()).toContainText("Direct ping to coder");

    // Uninvite removes the guest indicator.
    await composer.fill("/uninvite @reviewer");
    await composer.press("Enter");
    await expect(page.getByText("Removed @reviewer from this chat.")).toBeVisible();
    await expect(page.locator(".header-guests")).toHaveCount(0);
  } finally {
    if (!coder.child.killed) coder.child.kill("SIGTERM");
    if (!reviewer.child.killed) reviewer.child.kill("SIGTERM");
  }
});
