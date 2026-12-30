/** What a submitted page gets for its `botdepot.js` line. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KIT_COLORS, withPageKit } from "../../../../src/server/documents/page-kit.ts";
import { loadThemes, type Roles } from "../../../../src/server/documents/theme-values.ts";

function themeValue(roles: Roles, name: string): string | undefined {
  const value = roles[name];
  return typeof value === "string" ? value : value?.default;
}

describe("withPageKit", () => {
  it("fills in the line and keeps every other byte", () => {
    const page = Buffer.from('<p>Größe 👍 $&</p><script src="botdepot.js"></script>\xff', "utf8");
    const kit = withPageKit(page).toString("utf8");
    assert.ok(kit.startsWith("<p>Größe 👍 $&</p><style>@property --bd-"));
    assert.ok(kit.endsWith("</script>ÿ"));
    assert.doesNotMatch(kit, /src="botdepot/);
    assert.doesNotMatch(kit, /\n/, "the lines in errors are those of the page");
    assert.match(
      withPageKit(Buffer.from("<script src=./botdepot.js></script>")).toString(),
      /@layer/,
    );
    const plain = Buffer.from("<p>No kit</p>");
    assert.equal(withPageKit(plain), plain);
  });

  it("has the colors of the app", async () => {
    const themes = await loadThemes("src/web/base/style/theme.stylex.ts");
    for (const [name, [light, dark]] of Object.entries(KIT_COLORS)) {
      assert.equal(themeValue(themes.lightTheme, name), light, name);
      assert.equal(themeValue(themes.theme, name), dark, name);
    }
  });
});
