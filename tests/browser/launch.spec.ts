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

test("terminating a launched agent from the drawer keeps the session to launch again", async ({
  page,
}) => {
  await page.goto("/");
  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/scripts/`);
  await dir.press("Enter");
  const composer = page.getByPlaceholder(/Message the agent/i);
  await expect(composer).toBeVisible();
  // Only a conversation the agent answered is reopened on continue. The mock agent names the
  // session after its first prompt.
  await composer.fill("Remember this");
  await composer.press("Enter");
  await expect(page.locator(".agent-reply").last()).toContainText("Remember this");

  await page.getByRole("button", { name: "Open sessions" }).click();
  const row = page.locator(".session-row", { hasText: "Remember this" });
  await row.hover();
  await row.getByRole("button", { name: "Terminate agent of Remember this" }).click();
  // Terminating asks in a popover anchored to the button.
  await page.getByRole("alertdialog").getByRole("button", { name: "Terminate" }).click();
  await expect(page.getByText("The agent was terminated.")).toBeVisible();

  await page.keyboard.press("Escape");
  await page.locator(".dock-hint").getByText("open to continue it").click();
  await expect(page.getByRole("heading", { name: "Session ended" })).toBeVisible();
  await page.locator(".continue-session").getByRole("button", { name: "Launch" }).click();
  await expect(page.getByText("Continued the agent's earlier conversation.")).toBeVisible();

  // From the start screen, terminating and restarting a launchable session stays on the start screen.
  await page.goto("/");
  const recentItem = page.locator(".recent-session-item", { hasText: "Remember this" }).first();
  await recentItem.getByRole("button", { name: "Terminate agent of Remember this" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Terminate" }).click();
  const restartBtn = recentItem.getByRole("button", {
    name: "Continue Remember this with Mock agent",
  });
  await expect(restartBtn).toBeEnabled();
  await restartBtn.click();
  await expect(
    recentItem.getByRole("button", { name: "Terminate agent of Remember this" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
});
