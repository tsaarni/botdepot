/** End-to-end browser test for launching an agent from the start screen and the drawer, terminating it, and launching it again. */
import path from "node:path";
import { expect } from "@playwright/test";
import { test } from "./test.ts";

const repoDir = process.cwd();
const repoDirName = path.basename(repoDir);

test("the launch form completes a directory, starts the agent there, launches it again after terminating, starts another from the folder heading, and one from the team menu", async ({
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
  await nav.getByRole("radio", { name: "By directory" }).click();
  await nav.getByRole("button", { name: new RegExp(`^${repoDirName}`) }).hover();
  await nav.getByRole("button", { name: `New session in ${repoDirName}` }).click();
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page).toHaveURL(/\/s\/[0-9a-f]+$/);
  await expect(nav).toBeHidden();

  // Add to team starts a teammate in the same directory, and the page stays on this session.
  const url = page.url();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add to team…" }).click();
  const search = page.getByRole("textbox", { name: "Find a session" });
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: "Start a new agent…" }).click();
  await page.getByRole("option", { name: "Mock agent" }).click();
  const teamMenu = page.getByRole("button", { name: "Team of 2" });
  await expect(teamMenu).toBeVisible();
  await expect(page).toHaveURL(url);
  // The first session still runs, so the add page offers it, with focus in the search field.
  await teamMenu.click();
  await page.getByRole("menuitem", { name: "Add agent…" }).click();
  await expect(search).toBeFocused();
});
