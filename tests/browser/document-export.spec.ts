/** Browser test of exported documents, from files without a server: the menu leads to a page, whose scripts walk through a diagram and play an animation. Without scripts and in print, the steps are listed. */
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { attachMockAgent } from "../harness/attach-mock.ts";
import { callTool, test, testConfigDir } from "./test.ts";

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

<Diagram id="motion">

\`\`\`json
{"nodes": {"a": "Alice", "b": {"box": "Bob: 0", "width": 90}}, "grid": ["a b"], "gap": 160, "edges": ["a -> b"]}
\`\`\`

\`\`\`js
const lost = option("Network", ["Good", "Bad"]) === "Bad";
step("Alice sends *five*.", () => send("a->b", "5", { id: "m", lost: lost ? 0.5 : undefined, keep: lost }));
if (lost) step("Nothing arrives.", () => tone("m", "error"));
else step("Bob has it.", () => set("b", "Bob: 5"));
step("The end.", () => pulse("b"));
\`\`\`

</Diagram>
`;

test("exported documents lead to each other and step through a diagram", async ({
  page,
  browser,
}, testInfo) => {
  const at = (...names: string[]) => testInfo.outputPath(...names);
  mkdirSync(at("docs"));
  writeFileSync(at("docs", "index.md"), "# Home\n");
  writeFileSync(at("docs", "flow.mdx"), source);
  const { child, sessionId } = await attachMockAgent({ configDir: testConfigDir });
  try {
    for (const output of ["site", "one.html"]) {
      // The agent's host connects a moment after its session is ready.
      await expect(async () => {
        const { text } = await callTool(sessionId, "export_documents", {
          paths: [at("docs")],
          output: at(output),
        });
        expect(text).toContain("Exported");
      }).toPass();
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

    const flow = page.locator("[data-figure-id=flow]");
    await expect(flow.getByText("2 steps")).toBeVisible();
    await flow.getByRole("button", { name: "Start steps" }).click();
    await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "focus");
    await flow.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByText("It answers.")).toBeVisible();
    await expect(page.getByText("It asks.")).toBeHidden();
    await expect(page.locator("[data-id=server]")).toHaveAttribute("data-state", "focus");
    await expect(page.locator("[data-id=client]")).toHaveAttribute("data-state", "dim");

    // The animation plays, and another choice starts another run from the first picture.
    const motion = page.locator("[data-figure-id=motion]");
    const bob = motion.locator("[data-id=b].relabel text");
    const message = motion.locator("[data-item$='/m']:visible");
    await motion.getByRole("button", { name: "Start steps" }).click();
    await expect(motion.locator("em:visible")).toHaveText("five");
    await expect(message).toHaveText("5");
    await motion.getByRole("button", { name: "Next step" }).click();
    await expect(bob).toHaveText("Bob: 5");
    await expect(message).toHaveCount(0);
    await motion.getByRole("radio", { name: "Bad" }).click();
    await expect(bob).toHaveText("");
    await expect(motion.getByText("3 steps").locator("visible=true")).toBeVisible();
    await motion.getByRole("button", { name: "Start steps" }).click();
    await motion.getByRole("button", { name: "Next step" }).click();
    await expect(motion.getByText("Nothing arrives.")).toBeVisible();
    await expect(message).toHaveClass(/tone-error/);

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
    const chosen = (name: string) => page.getByRole("radio", { name });
    await expect(chosen(first ? "System" : "Dark")).toBeChecked();
    await chosen(first ? "Dark" : "Light").click();
    const canvas = await root.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.reload();
    await expect(chosen(first ? "Dark" : "Light")).toBeChecked();
    await expect(root).toHaveCSS("background-color", canvas);

    // Print lists the steps, also after some were played, and has nothing to press.
    await page.emulateMedia({ media: "print" });
    await expect(flow.getByText("It asks.")).toBeVisible();
    await expect(flow.getByText("It answers.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start steps" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Pages" })).toBeHidden();
    await page.emulateMedia({ media: null });
  }
  expect(errors).toEqual([]);

  // Without scripts, the first pictures and the steps of the first choices show.
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const plain = await context.newPage();
    for (const start of [at("site", "index.html"), at("one.html")]) {
      await plain.goto(pathToFileURL(start).href);
      const heading = (name: string) => plain.getByRole("heading", { name, level: 1 });
      await expect(heading("Home")).toBeVisible();
      if (start.endsWith("index.html"))
        await plain.getByRole("navigation").getByRole("link", { name: "Flow" }).first().click();
      await expect(heading("Flow")).toBeVisible();

      const flow = plain.locator("[data-figure-id=flow]");
      await expect(flow.locator("[data-id=client]")).toBeVisible();
      await expect(flow.getByText("It asks.")).toBeVisible();
      await expect(flow.getByText("It answers.")).toBeVisible();
      const motion = plain.locator("[data-figure-id=motion]");
      await expect(motion.locator("[data-id=b]").first()).toBeVisible();
      await expect(motion.locator("li:visible")).toHaveText([
        "Alice sends five.",
        "Bob has it.",
        "The end.",
      ]);
      await expect(plain.getByRole("button", { name: "Start steps" })).toHaveCount(0);
      await expect(plain.getByRole("radio")).toHaveCount(0);
    }
  } finally {
    await context.close();
  }
});
