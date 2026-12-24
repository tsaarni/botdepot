/** Browser test of exported documents, from files without a server: the menu leads to a page, whose script walks through a diagram. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { attachMockAgent } from "../mock-agent/presets.ts";
import { test, testConfigDir } from "./test.ts";

const source = `# Flow

<Diagram id="flow">

\`\`\`json
{
  "nodes": {"client": {"box": "Client"}, "server": {"box": "Server"}},
  "grid": ["client server"],
  "edges": ["client -> server"],
  "steps": [{"focus": "client", "text": "It asks."}, {"focus": "server", "text": "It answers."}]
}
\`\`\`

</Diagram>
`;

test("exported documents lead to each other and step through a diagram", async ({
  page,
}, testInfo) => {
  const at = (...names: string[]) => testInfo.outputPath(...names);
  mkdirSync(at("docs"));
  writeFileSync(at("docs", "index.md"), "# Home\n");
  writeFileSync(at("docs", "flow.mdx"), source);
  const { child, sessionId } = await attachMockAgent({ configDir: testConfigDir });
  try {
    const { url, token } = JSON.parse(
      readFileSync(path.join(testConfigDir, "server.json"), "utf8"),
    );
    for (const output of ["site", "one.html"]) {
      const response = await fetch(`${url}/api/tools/export_documents`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-botdepot-session": sessionId,
        },
        body: JSON.stringify({ paths: at("docs"), output: at(output) }),
      });
      expect(await response.text()).toContain("Exported");
    }
  } finally {
    child.kill();
  }

  // The page's policy refuses with an error in the console.
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  for (const start of [at("site", "index.html"), at("one.html")]) {
    await page.goto(pathToFileURL(start).href);
    const heading = (name: string) => page.getByRole("heading", { name, level: 1 });
    await expect(heading("Home")).toBeVisible();
    await expect(heading("Flow")).toBeHidden();
    await page.getByRole("navigation").getByRole("link", { name: "Flow" }).first().click();
    await expect(heading("Flow")).toBeVisible();
    await expect(heading("Home")).toBeHidden();

    await expect(page.getByText("2 steps")).toBeVisible();
    await page.getByRole("button", { name: "Start steps" }).click();
    await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "focus");
    await page.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByText("It answers.")).toBeVisible();
    await expect(page.getByText("It asks.")).toBeHidden();
    await expect(page.locator("[data-id=server]")).toHaveAttribute("data-state", "focus");
    await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "dim");

    // The start of a word in the text of the other page leads to its heading.
    await page.goBack();
    await expect(heading("Home")).toBeVisible();
    await page.keyboard.press("/");
    await page.keyboard.type("answ");
    await expect(page.getByRole("option")).toHaveText("Flow");
    await page.keyboard.press("Enter");
    await expect(heading("Flow")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible();

    // The first of the two pages leaves its choice to the second.
    const root = page.locator("html");
    const first = start.endsWith("index.html");
    await expect(root).toHaveAttribute("data-appearance", first ? "system" : "dark");
    await page.getByRole("radio", { name: first ? "Dark" : "Light" }).click();
    const canvas = await root.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.reload();
    await expect(root).toHaveAttribute("data-appearance", first ? "dark" : "light");
    await expect(root).toHaveCSS("background-color", canvas);
  }
  expect(errors).toEqual([]);
});
