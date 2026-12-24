/** Browser test of an exported document: its script walks through a diagram, from a file without a server. */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { attachMockAgent } from "../mock-agent/presets.ts";
import { test, testConfigDir } from "./test.ts";

const source = `<Diagram id="flow">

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

test("an exported document steps through its diagram", async ({ page }, testInfo) => {
  const [document, exported] = ["flow.mdx", "flow.html"].map((name) => testInfo.outputPath(name));
  writeFileSync(document, source);
  const { child, sessionId } = await attachMockAgent({ configDir: testConfigDir });
  try {
    const { url, token } = JSON.parse(
      readFileSync(path.join(testConfigDir, "server.json"), "utf8"),
    );
    const response = await fetch(`${url}/api/tools/export_documents`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-botdepot-session": sessionId,
      },
      body: JSON.stringify({ paths: document, output: exported }),
    });
    expect(await response.text()).toContain("Exported");
  } finally {
    child.kill();
  }

  // The page's policy refuses with an error in the console.
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(pathToFileURL(exported).href);

  await expect(page.getByText("2 steps")).toBeVisible();
  await page.getByRole("button", { name: "Start steps" }).click();
  await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "focus");
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(page.getByText("It answers.")).toBeVisible();
  await expect(page.getByText("It asks.")).toBeHidden();
  await expect(page.locator("[data-id=server]")).toHaveAttribute("data-state", "focus");
  await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "dim");
  expect(errors).toEqual([]);
});
