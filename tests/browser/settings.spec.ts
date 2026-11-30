/** End-to-end browser tests for the settings page that edits `config.yaml`. */
import { expect, test } from "@playwright/test";

test("the settings page adds an agent that the start screen then lists", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings$/);

  // `scripts/test-server.ts` configures only the mock agent.
  const mock = page.getByRole("group", { name: "Mock agent" });
  await expect(mock.getByLabel("Id")).toHaveValue("mock");
  const command = await mock.getByLabel("Command").inputValue();
  const args = await mock.getByLabel("Arguments").inputValue();
  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();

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
  await expect(page.getByText("Up to date")).toBeVisible();

  // The launch form lists it at once, without a restart.
  await page.getByTitle("Back to start screen").click();
  await expect(page.getByRole("radio", { name: "Second mock" })).toBeVisible();

  // Remove it again so other tests see only the mock agent.
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole("button", { name: "Remove Second mock" }).click();
  await save.click();
  await expect(page.getByText("Up to date")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "Mock agent" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Second mock" })).toHaveCount(0);
});

test("with no agents, the start screen points to the settings page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  const mock = page.getByRole("group", { name: "Mock agent" });
  const command = await mock.getByLabel("Command").inputValue();
  const args = await mock.getByLabel("Arguments").inputValue();
  const save = page.getByRole("button", { name: "Save" });
  await page.getByRole("button", { name: "Remove Mock agent" }).click();
  await save.click();
  await expect(page.getByText("Up to date")).toBeVisible();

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
  await expect(page.getByText("Up to date")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "Mock agent" })).toBeChecked();
});

test("the tools choice saves and loads again", async ({ page }) => {
  await page.goto("/settings");
  const tools = page.getByRole("group", { name: "Agents submit diagrams with" });
  const mcp = tools.getByRole("button", { name: "MCP tools" });
  const shell = tools.getByRole("button", { name: "Shell commands" });
  await expect(mcp).toHaveAttribute("aria-pressed", "true");
  await shell.click();
  const save = page.getByRole("button", { name: "Save" });
  await save.click();
  await expect(page.getByText("Up to date")).toBeVisible();

  await page.reload();
  await expect(shell).toHaveAttribute("aria-pressed", "true");

  // Back to the default so other tests attach the MCP server.
  await mcp.click();
  await save.click();
  await expect(page.getByText("Up to date")).toBeVisible();
});

test("the color scheme applies to open pages and saves", async ({ page }) => {
  await page.goto("/settings");
  const schemes = page.getByRole("group", { name: "Color scheme" });
  const save = page.getByRole("button", { name: "Save" });
  await expect(schemes.getByRole("button", { name: "System" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await schemes.getByRole("button", { name: "Light" }).click();
  await save.click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light");

  await schemes.getByRole("button", { name: "Dark" }).click();
  await save.click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await page.reload();
  await expect(schemes.getByRole("button", { name: "Dark" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Back to the default for the other tests.
  await schemes.getByRole("button", { name: "System" }).click();
  await save.click();
  await expect(page.getByText("Up to date")).toBeVisible();
});
