/** End-to-end browser test for launching an agent from the start screen, terminating it, and launching it again. */
import { expect } from "@playwright/test";
import { test } from "./test.ts";

const repoDir = process.cwd();

test("the launch form completes a directory, starts the agent there, and launches it again after terminating", async ({
  page,
}) => {
  await page.goto("/");

  // `scripts/test-server.ts` configures only the mock agent, so it is selected.
  await expect(page.getByRole("button", { name: "Agent: Mock agent" })).toBeVisible();

  const dir = page.getByRole("combobox", { name: "Project directory" });
  await dir.fill(`${repoDir}/tests/mo`);
  await expect(page.getByRole("option", { name: "mock-agent/" })).toBeVisible();
  await dir.press("Tab");
  await expect(dir).toHaveValue(`${repoDir}/tests/mock-agent/`);

  await dir.fill(`${repoDir}/`);
  await dir.press("Enter");
  await expect(page).toHaveURL(/\/s\/[0-9a-f]+$/);

  // Only a conversation the agent answered is reopened on continue. The mock agent names the
  // session after its first prompt.
  const composer = page.getByPlaceholder(/Message the agent/i);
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
  const card = page.getByRole("region", { name: "Session ended" });
  await card.getByRole("button", { name: /^Launch / }).click();
  await expect(page.getByText("Continued the agent's earlier conversation.")).toBeVisible();
});
