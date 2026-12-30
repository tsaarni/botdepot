/** End-to-end browser tests of core session flows against the mock agent: replies, permissions, attachments, elicitation, steering, slash commands and skills, continuing, the drawer, team chat, and animations in replies. */
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { expect } from "@playwright/test";
import { attachMockAgent } from "../harness/attach-mock.ts";
import { callTool, test, testConfigDir } from "./test.ts";

/** The mock agent runs in the repository, so its sessions are grouped under the checkout's name. */
const repoDirName = path.basename(process.cwd());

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

/** An animation as an agent submits it: a diagram, and the script of its steps. */
const ANIMATION = `\`\`\`json
{"nodes": {"a": "Alice", "b": {"box": "Bob: 0", "width": 90}}, "grid": ["a b"], "gap": 160, "edges": ["a -> b"]}
\`\`\`

\`\`\`js
step("Alice sends *five*.", () => send("a->b", "5", { id: "m", keep: true }));
step("Bob has it.", () => { hide("m"); set("b", "Bob: 5"); });
\`\`\`
`;

test("streams mock replies, folds work trace, handles permissions, attachments, elicitation, and an animation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { url, sessionId, child } = await attach();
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
    await expect(page.getByText("−1", { exact: true })).toBeVisible();

    // Click the prose link to AGENTS.md to open the right-side FileDrawer.
    await page.getByRole("link", { name: "AGENTS.md" }).click();
    const drawer = page.getByRole("complementary", { name: /File viewer: AGENTS\.md/i });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Show preview" }).click();
    await expect(drawer.getByRole("heading", { name: "AGENTS.md" })).toBeVisible();

    await drawer.getByRole("button", { name: "Close file viewer" }).click();
    await expect(drawer).toBeHidden();

    // The list of files opens the closed file again, and any other file by its path.
    const files = page.getByRole("dialog", { name: "Files of this session" });
    await page.keyboard.press("ControlOrMeta+o");
    await expect(files.getByRole("button", { name: /^AGENTS\.md/ })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(files).toBeHidden();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("ControlOrMeta+o");
    await page.keyboard.type("src/shared/ui-sp");
    await expect(files.getByRole("button", { name: "ui-spots.ts" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(files.getByRole("textbox")).toHaveValue("src/shared/ui-spots.ts");
    await page.keyboard.press("Enter");
    const opened = page.getByRole("complementary", { name: "File viewer: src/shared/ui-spots.ts" });
    await expect(opened).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toBeHidden();

    // Quote a section, selected text, and a diagram element of a rendered document.
    await page.getByRole("link", { name: "the review" }).click();
    const review = page.getByRole("complementary", { name: /File viewer: .*review\.mdx/ });
    await expect(review.getByText("Read from the document's directory")).toBeVisible();
    const chips = page.locator(".composer-references");
    const findings = review.getByRole("heading", { name: "Findings" });
    await findings.hover();
    await findings.getByRole("button", { name: "Quote section" }).click();
    await expect(chips).toContainText("Findings");
    await review.getByText("The cache never expires an entry.").click({ clickCount: 3 });
    const quotePill = review.getByRole("button", { name: "Quote", exact: true });
    await expect(quotePill).toBeVisible();
    await page.keyboard.press("q");
    await expect(chips).toContainText("“The cache never expires…” · review.mdx");
    // An item of a walkthrough quotes like other text.
    await review.getByText("The client asks").click({ clickCount: 3 });
    await expect(quotePill).toBeVisible();
    await page.keyboard.press("q");
    await expect(chips).toContainText("“The client asks");
    // Pointing at a legend entry highlights its category and dims the rest.
    const element = (id: string) => review.locator(`[data-id="${id}"]`).first();
    await review.getByRole("button", { name: "Highlight Memory" }).hover();
    await expect(element("cache")).toHaveAttribute("data-state", "focus");
    await expect(element("db")).toHaveAttribute("data-state", "dim");
    await element("cache").click();
    await expect(element("db")).not.toHaveAttribute("data-state");
    await quotePill.click();
    await expect(chips).toContainText("Cache");
    await composer.fill("Fix these");
    await composer.press("Enter");
    const quoted = page.locator(".agent-reply").last();
    await expect(quoted).toContainText('Quoted section "Findings", lines 19-24 of');
    await expect(quoted).toContainText("in the rendered document, from line 21 of");
    await expect(quoted).toContainText('element id="cache" label="Cache"');
    // A sent chip opens the document at its place again.
    await review.getByRole("button", { name: "Close file viewer" }).click();
    await page.locator(".user-message").last().getByText("Findings").click();
    await expect(findings).toBeInViewport();
    await review.getByRole("button", { name: "Close file viewer" }).click();

    // Attached files reach the agent as ACP content blocks, which the mock agent echoes. The file
    // input lives in the dock, which a click on the prompt opens.
    await composer.click();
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
    await composer.fill("Analyze these");
    await composer.press("Enter");
    await expect(previews).toHaveCount(0);
    const userAttachments = page.locator(".user-attachments");
    await expect(userAttachments.locator('img[alt="shot.png"]')).toBeVisible();
    await expect(userAttachments.getByRole("link", { name: "notes.md" })).toBeVisible();
    const reply = page.locator(".agent-reply").last();
    await expect(reply).toContainText("[image:image/png]");
    await expect(reply).toContainText("[resource:text/markdown:text]");
    await expect(reply).toContainText("[resource:application/pdf:blob]");

    // An elicitation form sends its typed answers back to the agent.
    await composer.fill("/elicit");
    await composer.press("Enter");
    const form = page.getByRole("region", { name: "Choose how to configure the deployment." });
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

    // A URL elicitation shows the link and accepts.
    await composer.fill("/elicit-url");
    await composer.press("Enter");
    const urlCard = page.getByRole("region", { name: "Open the verification page to continue." });
    await expect(urlCard.getByRole("link", { name: "https://example.com/verify" })).toHaveAttribute(
      "href",
      "https://example.com/verify",
    );
    await urlCard.getByRole("button", { name: "Continue" }).click();
    await expect(urlCard).toBeHidden();
    await expect(page.locator(".agent-reply").last()).toContainText('{"action":"accept"}');

    // A submitted animation plays in the reply that shows it, by buttons and by keys.
    const submitted = await callTool(sessionId, "submit_diagram", {
      id: "motion",
      source: ANIMATION,
    });
    expect(submitted.isError, submitted.text).toBeFalsy();
    await composer.fill("/figure motion");
    await composer.press("Enter");
    const motion = page.locator(".agent-reply").last();
    const bob = motion.locator("[data-id=b].relabel text");
    const message = motion.locator("[data-item$='/m']:visible");
    await expect(motion.getByText("Shown by the mock.")).toBeVisible();
    await expect(motion.getByText("2 steps")).toBeVisible();
    await expect(message).toHaveCount(0);
    await motion.getByRole("button", { name: "Start steps" }).click();
    await expect(motion.locator("em:visible")).toHaveText("five");
    await expect(message).toHaveText("5");
    await page.keyboard.press("ArrowRight");
    await expect(motion.getByText("Bob has it.")).toBeVisible();
    await expect(bob).toHaveText("Bob: 5");
    await expect(message).toHaveCount(0);
    await motion.getByRole("button", { name: "Start over" }).click();
    await expect(bob).toHaveText("");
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

    // Enter queues while the agent works; clicking the queued pill expands to offer Steer.
    await prompt.focus();
    await page.keyboard.type("queued note");
    await page.keyboard.press("Enter");
    await expect(panel).toHaveAttribute("data-open", "false");
    await page.getByRole("button", { name: /1 queued/ }).click();
    await expect(panel).toHaveAttribute("data-open", "true");

    const queued = page.locator(".queued-prompts");
    await expect(queued).toContainText("queued note");
    await queued.getByRole("button", { name: "Steer" }).click();
    await expect(queued).toHaveCount(0);
    await expect(page.getByText("Steered: queued note")).toBeVisible();

    // Ctrl+Enter steers the draft directly; the dock is still open from the Steer click.
    await prompt.focus();
    await page.keyboard.type("direct note");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByText("Steered: direct note")).toBeVisible();
    await expect(page.locator(".steered-mark")).toHaveCount(2);

    // Escape twice stops the turn.
    await prompt.press("Escape");
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveAttribute("placeholder", /Message the agent/);
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("slash commands complete from a popup, /clear starts a new conversation, Edit replaces a prompt, and an earlier conversation resumes", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();
    await prompt.focus();
    await prompt.fill("hello before clear");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    // Typing filters the command popup; Tab completes and shows the command's input hint.
    await prompt.focus();
    await page.keyboard.type("/lo");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await expect(menu.getByRole("option")).toHaveText([/\/long/]);
    await page.keyboard.press("Tab");
    await expect(prompt).toHaveValue("/long ");
    await expect(menu).toBeHidden();
    await expect(page.locator(".composer-actions")).toContainText("paragraph count");

    // A skill is tagged in the menu, and sending it gives the agent the skill's text.
    await prompt.fill("/botdepot-rev");
    await expect(menu.getByRole("option")).toHaveText([/\/botdepot-review.*Skill/]);
    await prompt.fill("/botdepot-review pr 7");
    await prompt.press("Enter");
    await expect(page.getByText(/^ARGUMENTS: pr 7/)).toBeVisible();

    // The context gauge opens the usage popover and stays a single control while it is open.
    await prompt.fill("/usage 42");
    await prompt.press("Enter");
    await expect(page.getByText("Context usage is now 42%.")).toBeVisible();
    const gauge = page.locator('[data-ui-spot="context-gauge"]');
    await gauge.click();
    const usage = page.getByRole("dialog", { name: "Usage" });
    await expect(usage).toContainText("Context window");
    await expect(usage).toContainText("Cost so far");
    await expect(gauge).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(usage).toBeHidden();

    // Enter runs /clear: the earlier conversation is hidden and a notice confirms it.
    await prompt.fill("/cle");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Started a new conversation/)).toBeVisible();
    const timeline = page.locator(".timeline-scroller");
    await expect(timeline.getByText("hello before clear")).toHaveCount(0);
    await expect(timeline.getByText("Echo (instant)")).toHaveCount(0);

    // The agent answers in its new session.
    await prompt.focus();
    await prompt.fill("after clear");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    // Edit loads a sent prompt into the composer; sending it replaces that prompt and its reply,
    // then brings back the draft it set aside.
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

    // The switcher lists the current conversation and the one /clear set aside: read it, then
    // resume it.
    const line = page.locator('[data-ui-spot="earlier-conversations"]');
    const switcher = page.getByRole("dialog", { name: "Conversations" });
    await line.getByRole("button", { name: "2 conversations" }).click();
    await expect(switcher.getByRole("button", { name: /Current/ })).toContainText("after clear");
    await switcher.getByRole("button", { name: /^hello before clear/ }).click();
    await expect(
      page.locator(".earlier-conversation .user-message", { hasText: "hello before clear" }),
    ).toBeVisible();
    await expect(timeline.getByText("You said: edited")).toHaveCount(0);
    // The search goes to a result in the current conversation, and to one from before /clear.
    const search = page.getByRole("dialog", { name: "Search conversations" });
    await page.keyboard.press("ControlOrMeta+Shift+F");
    await search.getByRole("textbox").fill("SAID edited");
    await search.getByRole("button", { name: /You said: edited/ }).click();
    await expect(timeline.getByText("You said: edited")).toBeInViewport();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await search.getByRole("textbox").fill("before hello");
    await search.locator("[data-row]", { has: page.getByTitle("Prompt") }).click();
    await expect(
      page.locator(".earlier-conversation .user-message", { hasText: "hello before clear" }),
    ).toBeInViewport();
    // While reading, a card in the composer's place offers Resume.
    await page.locator(".reading-card").getByRole("button", { name: "Resume" }).click();
    await expect(timeline.getByText("Resumed an earlier conversation.")).toBeVisible();
    // The composer comes back with the draft it held.
    await expect(prompt).toHaveValue("unsent draft");
    await prompt.fill("");
    await prompt.fill("back again");
    await prompt.press("Enter");
    await expect(timeline.getByText("You said: back again")).toBeVisible();
    await expect(timeline.getByText(/Turn [2-9] of this conversation/).last()).toBeVisible();

    // Delete all but current, once confirmed, removes the conversation the resume set aside.
    await line.getByRole("button", { name: "2 conversations" }).click();
    await switcher.getByRole("button", { name: "Delete all but current…" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(line).toBeHidden();
  } finally {
    if (!child.killed) child.kill("SIGTERM");
  }
});

test("an ended session continues with the agent's earlier conversation and mode", async ({
  page,
}) => {
  const agentArgs = ownAgentName("mock-continue");
  const first = await attach([], agentArgs);
  let second: ChildProcess | undefined;
  try {
    await page.goto(first.url);
    await expect(page.getByText("Mock Agent").first()).toBeVisible();

    // Clicking the prompt expands the dock so the mode picker is reachable.
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.click();
    await page.getByRole("button", { name: "Mode: Default" }).click();
    await page.getByRole("option", { name: "Plan" }).click();
    await expect(page.getByRole("button", { name: "Mode: Plan" })).toBeVisible();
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

    // Continuing by id reopens the ACP session in the same BotDepot session and reapplies the mode.
    const continued = await attach(["--continue", sessionId], agentArgs);
    second = continued.child;
    expect(continued.url).toBe(first.url);
    await expect(page.getByText("Continued the agent's earlier conversation.")).toBeVisible();
    await expect(page.getByText("first question").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Mode: Plan" })).toBeVisible();

    await prompt.focus();
    await prompt.fill("second question");
    await prompt.press("Enter");
    await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();
  } finally {
    if (!first.child.killed) first.child.kill("SIGTERM");
    if (second && !second.killed) second.kill("SIGTERM");
  }
});

test("sessions drawer orders by time or directory, shows details, and deletes a group", async ({
  page,
}) => {
  const { url, child } = await attach();
  try {
    await page.goto(url);
    const prompt = page.getByRole("combobox", { name: "Prompt" });
    await prompt.fill("hello drawer");
    await prompt.press("Enter");
    await expect(page.getByText("Echo (instant)")).toBeVisible();

    // A menu opened from the keyboard takes focus, moves with the arrow keys, and gives focus back.
    const more = page.getByRole("button", { name: "More", exact: true });
    await more.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "More" });
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Add to team…" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByRole("menuitem").last()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();

    await page.getByRole("button", { name: "Open sessions" }).click();
    const nav = page.getByRole("navigation", { name: "Sessions" });
    const active = nav.locator('[aria-current="page"]');

    // Recent activity is the default: day groups, and a hover card with the session's details.
    await nav.getByRole("radio", { name: "By recent activity" }).click();
    await expect(nav.getByRole("button", { name: /^Today/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await active.hover();
    const card = page.getByRole("tooltip");
    await expect(card).toContainText("hello drawer");
    await expect(card).toContainText("prompt");
    await expect(card).toContainText(repoDirName);

    // By directory: a heading per folder.
    const byDirectory = nav.getByRole("radio", { name: "By directory" });
    await byDirectory.click();
    await expect(byDirectory).toBeChecked();
    const folder = nav.getByRole("button", { name: new RegExp(`^${repoDirName}`) });
    // The arrow keys change the order too, and leave the focus on the switch, not in the list.
    await page.keyboard.press("ArrowUp");
    await expect(nav.getByRole("radio", { name: "By recent activity" })).toBeFocused();
    await expect(folder).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(byDirectory).toBeFocused();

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

test("team chat: team menu, /invite, @name routing, Quote chips, send_message, and removal", async ({
  page,
}) => {
  const coder = await attach(["--title", "Coder"]);
  const reviewer = await attach(
    ["--title", "Reviewer"],
    ["--set", 'agentInfo.name="mock-reviewer"', "--set", 'agentInfo.title="Reviewer Agent"'],
  );
  const reviewerId = reviewer.url.split("/s/")[1];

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
    await expect(page.getByText(/Added @reviewer \(Reviewer Agent\) to the team/)).toBeVisible();
    // In a team the name stays fixed: the title shows a lock instead of renaming.
    await expect(page.getByRole("button", { name: "Coder" })).toHaveCount(0);
    await expect(page.locator(".session-title")).toHaveAttribute("title", /@coder in a team/);
    await expect(page.locator(".team-pill")).toContainText("@reviewer");

    // Plain prompt goes only to Coder.
    await composer.fill("Hello coder");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Hello coder");
    // A team timeline reads like any chat: no run headed by the session's name.
    await expect(page.locator(".team-run")).toHaveCount(0);

    // Selecting a word inside one text node offers the Quote pill.
    const coderReply = page.locator(".agent-reply").last();
    await coderReply.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      if (!node?.textContent) throw new Error("reply has no text");
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(5, node.textContent.length));
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    });
    await expect(page.locator(".quote-pill")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.getSelection()?.removeAllRanges());

    // Click Quote on Coder's reply, then address @reviewer.
    await coderReply.hover();
    await coderReply.getByRole("button", { name: "Quote" }).click();
    await expect(page.locator(".composer-references")).toContainText("@coder's reply");
    await composer.fill("@reviewer Check edge cases");
    await expect(page.locator(".composer-route-hint")).toContainText(
      /To\s*@reviewer · Reviewer Agent/,
    );
    await composer.press("Enter");

    // Reviewer replies to user via send_message(to="user") without waking Coder.
    const toUser = await callTool(reviewerId, "send_message", {
      to: "user",
      session_id: coder.url.split("/s/")[1],
      message: "Found two edge cases.",
    });
    expect(toUser.isError).toBeUndefined();
    // A note to the user opens under a "From @reviewer" line.
    const note = page.locator(".agent-reply").last();
    await expect(note.locator(".message-step")).toContainText(/From @reviewer/);
    await expect(note).toContainText("Found two edge cases.");

    // Open Reviewer's own session: sees forwarded prompt with From session, and private chat stays isolated.
    // The @reviewer mention in the sent prompt opens the teammate's own session.
    await page.locator(".user-message").getByRole("button", { name: "@reviewer" }).last().click();
    await expect(page).toHaveURL(reviewer.url);
    await expect(page.locator(".team-pill")).toContainText("@coder");
    // The relayed prompt is the user's message, in a bubble like any other.
    await expect(page.locator(".user-message").first()).toContainText("Check edge cases");
    // Its send_message to the user shows as a step in its own timeline.
    await expect(page.locator(".message-step")).toContainText(/To @\S+ in @coder's chat/);
    await expect(page.locator(".agent-reply").first()).toContainText("Check edge cases");
    await composer.fill("Private side question");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Private side question");

    // Back in Coder with a click on its name in the pill: private side chat is absent; Quote
    // @reviewer's reply back to Coder.
    await page.getByRole("button", { name: "Open the session of @coder" }).click();
    await expect(page).toHaveURL(coder.url);
    await expect(page.locator(".timeline-frame")).not.toContainText("Private side question");
    const teammateReply = page.locator(".agent-reply").last();
    await teammateReply.hover();
    await teammateReply.getByRole("button", { name: "Quote" }).click();
    await expect(page.locator(".composer-references")).toContainText("@reviewer's reply");
    await composer.fill("Fix both issues");
    await composer.press("Enter");
    await expect(page.locator(".agent-reply").last()).toContainText("Fix both issues");

    // Direct agent-to-agent send_message wakes Coder and records the teammate's message.
    const toCoder = await callTool(reviewerId, "send_message", {
      to: "@coder",
      message: "Direct ping to coder",
    });
    expect(toCoder.isError).toBeUndefined();
    // A message that wakes Coder folds into one line naming the sender.
    const ping = page.locator(".incoming-message").last();
    await expect(ping).toContainText(/From @reviewer\s*Direct ping to coder/);
    await expect(page.locator(".agent-reply").last()).toContainText("Direct ping to coder");

    // The team menu removes a member, which ends a team of two; the More menu adds it again.
    await page.getByRole("button", { name: "Team of 2" }).click();
    await page.getByRole("menuitem", { name: "Remove @reviewer from the team" }).click();
    await expect(page.getByText("Removed @reviewer from the team.")).toBeVisible();
    await expect(page.locator(".team-pill")).toHaveCount(0);
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Add to team…" }).click();
    await page.getByRole("textbox", { name: "Find a session" }).fill("reviewer");
    await page.locator(".team-option", { hasText: "@reviewer" }).click();
    await expect(page.locator(".team-pill")).toContainText("@reviewer");
  } finally {
    if (!coder.child.killed) coder.child.kill("SIGTERM");
    if (!reviewer.child.killed) reviewer.child.kill("SIGTERM");
  }
});
