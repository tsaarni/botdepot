/** End-to-end browser test for launching an agent from the start screen and the drawer, terminating it, and launching it again. */
import path from "node:path";
import { expect } from "@playwright/test";
import { test } from "./test.ts";

const repoDir = process.cwd();
const repoDirName = path.basename(repoDir);

test("the launch form completes a directory, starts the agent there, launches it again after terminating, and starts another from the folder heading", async ({
  page,
}) => {
  await page.goto("/");

  // `tests/harness/test-server.ts` configures only the mock agent, so it is selected.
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

  // The folder heading's New session starts the only configured agent at once and opens it.
  const firstUrl = page.url();
  await page.getByRole("button", { name: "Open sessions" }).click();
  const nav = page.getByRole("navigation", { name: "Sessions" });
  await nav.getByRole("button", { name: "By directory" }).click();
  await nav.getByRole("button", { name: new RegExp(`^${repoDirName}`) }).hover();
  await nav.getByRole("button", { name: `New session in ${repoDirName}` }).click();
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page).toHaveURL(/\/s\/[0-9a-f]+$/);
  await expect(nav).toBeHidden();
});
