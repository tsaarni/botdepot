/** End-to-end browser tests for the settings page that edits `config.yaml`. */
import { expect, test } from "@playwright/test";

test("the settings page adds an agent that the start screen then lists", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings$/);

  // `scripts/test-server.ts` configures only the mock agent.
  await page.getByRole("button", { name: "Edit Mock agent" }).click();
  const mock = page.getByRole("group", { name: "Mock agent" });
  await expect(mock.getByLabel("Id")).toHaveValue("mock");
  const command = await mock.getByLabel("Command").inputValue();
  const args = await mock.getByLabel("Arguments").inputValue();
  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeHidden();

  // A new agent that is not built in needs a name and command.
  await page.getByRole("button", { name: "Other agent" }).click();
  const added = page.getByRole("group", { name: "New agent" });
  await added.getByLabel("Id").fill("second");
  await save.click();
  await expect(page.getByRole("alert")).toContainText('needs "name" and "command"');

  const second = page.getByRole("group", { name: "second" });
  await second.getByLabel("Name").fill("Second mock");
  await second.getByLabel("Command").fill(command);
  await second.getByLabel("Arguments").fill(args);
  await save.click();
  await expect(save).toBeHidden();

  // The launch form lists it at once, without a restart.
  await page.getByTitle("Back to start screen").click();
  await expect(page.getByRole("radio", { name: "Second mock" })).toBeVisible();

  // Remove it again so other tests see only the mock agent.
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole("button", { name: "Remove Second mock" }).click();
  await save.click();
  await expect(save).toBeHidden();
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "Mock agent" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Second mock" })).toHaveCount(0);
});

test("with no agents, the start screen points to the settings page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("button", { name: "Edit Mock agent" }).click();
  const mock = page.getByRole("group", { name: "Mock agent" });
  const command = await mock.getByLabel("Command").inputValue();
  const args = await mock.getByLabel("Arguments").inputValue();
  const save = page.getByRole("button", { name: "Save" });
  await page.getByRole("button", { name: "Remove Mock agent" }).click();
  await save.click();
  await expect(save).toBeHidden();

  await page.goto("/");
  const tip = page.locator(".settings-tip");
  await expect(tip).toContainText("Add agents in Settings to start them here.");
  await tip.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // Put the mock agent back for the other tests.
  await page.getByRole("button", { name: "Other agent" }).click();
  const added = page.getByRole("group", { name: "New agent" });
  await added.getByLabel("Id").fill("mock");
  const restored = page.getByRole("group", { name: "mock" });
  await restored.getByLabel("Name").fill("Mock agent");
  await restored.getByLabel("Command").fill(command);
  await restored.getByLabel("Arguments").fill(args);
  await save.click();
  await expect(save).toBeHidden();
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "Mock agent" })).toBeChecked();
});

test("the tools choice saves and loads again", async ({ page }) => {
  await page.goto("/settings");
  const tools = page.getByRole("radiogroup", { name: "Agents submit diagrams with" });
  const mcp = tools.getByRole("radio", { name: "MCP tools" });
  const shell = tools.getByRole("radio", { name: "Shell commands" });
  await expect(mcp).toHaveAttribute("aria-checked", "true");
  await shell.click();
  const save = page.getByRole("button", { name: "Save" });
  await save.click();
  await expect(save).toBeHidden();

  await page.reload();
  await expect(shell).toHaveAttribute("aria-checked", "true");

  // Back to the default so other tests attach the MCP server.
  await mcp.click();
  await save.click();
  await expect(save).toBeHidden();
});

test("the color scheme applies to open pages and saves", async ({ page }) => {
  await page.goto("/settings");
  const schemes = page.getByRole("radiogroup", { name: "Color scheme" });
  const save = page.getByRole("button", { name: "Save" });
  const system = schemes.getByRole("radio", { name: "System" });
  const light = schemes.getByRole("radio", { name: "Light" });
  const dark = schemes.getByRole("radio", { name: "Dark" });
  await expect(system).toHaveAttribute("aria-checked", "true");

  // ArrowRight moves selection and focus across the radiogroup.
  await system.focus();
  await page.keyboard.press("ArrowRight");
  await expect(light).toBeFocused();
  await expect(light).toHaveAttribute("aria-checked", "true");
  await save.click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light");

  await dark.click();
  await save.click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await page.reload();
  await expect(dark).toHaveAttribute("aria-checked", "true");

  // Back to the default for the other tests.
  await system.click();
  await save.click();
  await expect(save).toBeHidden();
});

test("browser line editing leaves Ctrl chords to the browser", async ({ page }) => {
  await page.goto("/settings");
  const keys = page.getByRole("radiogroup", { name: "Text field keys" });
  const save = page.getByRole("button", { name: "Save" });
  await expect(keys.getByRole("radio", { name: "Readline" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await keys.getByRole("radio", { name: "Browser" }).click();
  await save.click();
  await expect(save).toBeHidden();

  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill("/tmp/x");
  await dir.press("Control+u");
  await expect(dir).toHaveValue("/tmp/x");

  // Back to the default for the other tests.
  await page.goto("/settings");
  await keys.getByRole("radio", { name: "Readline" }).click();
  await save.click();
  await expect(save).toBeHidden();

  await page.goto("/");
  await dir.fill("/tmp/x");
  await dir.press("Control+u");
  await expect(dir).toHaveValue("");
});

test("agents reorder by keyboard or drag, and Discard drops the changes", async ({ page }) => {
  await page.goto("/settings");
  const rows = page.locator(".agent-list > li");
  const names = () => rows.locator("span > span:first-child").allInnerTexts();
  await page.getByRole("button", { name: "Kiro" }).click();
  await page.getByRole("button", { name: "Pi" }).click();
  await expect.poll(names).toEqual(["Mock agent", "Kiro", "Pi"]);

  // ↑ on a grip moves its agent up and keeps the focus on it.
  const piGrip = page.getByRole("button", { name: "Reorder Pi" });
  await piGrip.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect.poll(names).toEqual(["Pi", "Mock agent", "Kiro"]);
  await expect(piGrip).toBeFocused();

  // Dragging a grip below the last row moves the agent to the end.
  const box = await piGrip.boundingBox();
  const last = await rows.last().boundingBox();
  if (!box || !last) throw new Error("no layout");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, last.y + last.height - 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(names).toEqual(["Mock agent", "Kiro", "Pi"]);

  await page.getByRole("button", { name: "Discard" }).click();
  await expect.poll(names).toEqual(["Mock agent"]);
  await expect(page.getByRole("button", { name: "Save" })).toBeHidden();
});
