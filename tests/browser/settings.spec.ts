/** End-to-end browser test for the settings page that edits `config.yaml`. */
import { expect } from "@playwright/test";
import { test } from "./test.ts";

test("the settings page adds an agent that the start screen then lists", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // `tests/harness/test-server.ts` configures only the mock agent.
  await page.getByRole("button", { name: "Edit Mock agent" }).click();
  const mock = page.getByRole("group", { name: "Mock agent" });
  const command = await mock.getByLabel("Command").inputValue();
  const args = await mock.getByLabel("Arguments").inputValue();
  const save = page.getByRole("button", { name: "Save" });

  await page.getByRole("button", { name: "Other agent" }).click();
  const added = page.getByRole("group", { name: "New agent" });
  await added.getByLabel("Id").fill("second");
  const second = page.getByRole("group", { name: "second" });
  await second.getByLabel("Name").fill("Second mock");
  await second.getByLabel("Command").fill(command);
  await second.getByLabel("Arguments").fill(args);
  await save.click();
  await expect(save).toBeHidden();

  // The launch form lists it at once, without a restart.
  await page.getByTitle("Back to start screen").click();
  await page.getByRole("button", { name: "Agent: Mock agent" }).click();
  await expect(page.getByRole("option", { name: "Second mock" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Remove it again so a rerun starts from only the mock agent.
  await page.goBack();
  await page.getByRole("button", { name: "Remove Second mock" }).click();
  await save.click();
  await expect(save).toBeHidden();
});
