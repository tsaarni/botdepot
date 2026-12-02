/** End-to-end browser tests for launching an agent from the start screen with directory completion. */
import { expect, test } from "@playwright/test";

const repoDir = process.cwd();

test("the launch form completes a directory and starts the agent there", async ({ page }) => {
  await page.goto("/");

  // `scripts/test-server.ts` configures only the mock agent, so it is selected.
  await expect(page.getByRole("radio", { name: "Mock agent" })).toBeChecked();

  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/tests/mo`);
  await expect(page.getByRole("option", { name: "mock-agent/" })).toBeVisible();
  await dir.press("Tab");
  await expect(dir).toHaveValue(`${repoDir}/tests/mock-agent/`);

  await dir.fill(`${repoDir}/`);
  await dir.press("Enter");

  await expect(page).toHaveURL(/\/s\/[0-9a-f]+$/);
  await expect(page.getByText("Mock Agent").first()).toBeVisible();

  const composer = page.getByPlaceholder(/Message the agent/i);
  await composer.fill("hello from a launched agent");
  await composer.press("Enter");
  await expect(page.getByText("Echo (instant)")).toBeVisible();
});

test("the launch form offers the directories of earlier sessions", async ({ page }) => {
  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/docs/`);
  await dir.press("Enter");
  await expect(page.getByPlaceholder(/Message the agent/i)).toBeVisible();

  // Back on the start screen, typing part of the name lists it under Recent.
  await page.goto("/");
  await dir.fill("docs");
  const recent = page.getByRole("option", { name: /docs$/ });
  await expect(recent).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dir).toHaveValue(/\/docs\/$/);

  // Clicking the folder icon brings up the full recent directory list even with a full path typed.
  const folderBtn = page.getByRole("button", { name: "Recent directories" });
  const recentMenu = page.getByRole("listbox", { name: "Recent directories" });
  await folderBtn.click();
  await expect(recentMenu).toBeVisible();
  await expect(recentMenu.getByRole("option", { name: /docs$/ })).toBeVisible();
  await recentMenu.getByRole("option", { name: /docs$/ }).click();
  await expect(recentMenu).toHaveCount(0);
  await expect(dir).toHaveValue(/\/docs\/$/);

  // Clicking the folder icon again toggles the recent directory list open and closed.
  await folderBtn.click();
  await expect(recentMenu).toBeVisible();
  await folderBtn.click();
  await expect(recentMenu).toHaveCount(0);
});

test("the launch form reports a directory that does not exist", async ({ page }) => {
  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/no-such-directory`);
  await page.getByRole("button", { name: "Launch", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Not a directory");
});

test("a copy of a launched session launches its first agent from a fork", async ({ page }) => {
  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/tests/`);
  await dir.press("Enter");
  await expect(page.getByText("Mock Agent").first()).toBeVisible();

  // The idle placeholder shows once the agent is ready for prompts.
  const prompt = page.getByPlaceholder(/Message the agent/i);
  const sendBase = async (text: string, turn: number) => {
    await prompt.focus();
    await prompt.fill(text);
    await prompt.press("Enter");
    await expect(page.getByText(`Turn ${turn} of this conversation.`)).toBeVisible();
  };
  await sendBase("base one", 1);

  // Copy the base after its first turn from the drawer, and move the base on.
  await page.getByRole("button", { name: "Open sessions" }).click();
  const baseRow = page.locator(".session-row").filter({ has: page.locator("[aria-current=page]") });
  await baseRow.hover();
  await baseRow.locator(".session-copy-button").click();
  await page.keyboard.press("Escape");
  await sendBase("base two", 2);

  // Open the copy, which has no agent yet.
  await page.getByRole("button", { name: "Open sessions" }).click();
  await page.locator(".session-row").filter({ hasText: "(copy)" }).click();
  await expect(page.locator(".session-title")).toContainText("(copy)");
  await page.locator(".dock-hint").getByText("No agent attached yet").click();

  // Launch its agent from the composer: it forks the base after the first turn.
  await page.locator(".continue-session").getByRole("button", { name: "Launch" }).click();
  await expect(
    page.getByText("The agent continues from a fork of the copied conversation."),
  ).toBeVisible();
  await prompt.focus();
  await prompt.fill("copy work");
  await prompt.press("Enter");
  await expect(page.getByText("Turn 2 of this conversation.")).toBeVisible();
});

test("terminating a launched agent from the drawer keeps the session to launch again", async ({
  page,
}) => {
  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/scripts/`);
  await dir.press("Enter");
  await expect(page.getByPlaceholder(/Message the agent/i)).toBeVisible();

  await page.getByRole("button", { name: "Open sessions" }).click();
  const row = page.locator(".session-row", { hasText: "scripts" });
  await row.hover();
  await row.getByRole("button", { name: "Terminate agent of scripts" }).click();
  await expect(page.getByText("The agent was terminated.")).toBeVisible();

  await page.keyboard.press("Escape");
  await page.locator(".dock-hint").getByText("open to continue it").click();
  await expect(page.getByRole("heading", { name: "Session ended" })).toBeVisible();
  await page.locator(".continue-session").getByRole("button", { name: "Launch" }).click();
  await expect(page.getByText("Continued the agent's earlier conversation.")).toBeVisible();

  // From the start screen, terminating and restarting a launchable session stays on the start screen.
  await page.goto("/");
  const recentItem = page.locator(".recent-session-item", { hasText: "scripts" }).first();
  await recentItem.getByRole("button", { name: "Terminate agent of scripts" }).click();
  const restartBtn = recentItem.getByRole("button", { name: "Continue scripts with Mock agent" });
  await expect(restartBtn).toBeEnabled();
  await restartBtn.click();
  await expect(
    recentItem.getByRole("button", { name: "Terminate agent of scripts" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
});

test("the new session tabs switch between launching and attaching, and the choice is kept", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = page.getByRole("tab", { name: "From a terminal" });
  await expect(page.getByRole("tab", { name: "On the server host" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("combobox", { name: "Project directory" })).toBeVisible();

  await terminal.click();
  await expect(page.getByText(/^botdepot attach -- /)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Project directory" })).toHaveCount(0);

  await page.reload();
  await expect(terminal).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await terminal.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("combobox", { name: "Project directory" })).toBeVisible();
});
