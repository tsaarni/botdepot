import assert from "node:assert/strict";
import { it } from "node:test";
import { mergeClasses } from "../../../../src/server/documents/page-classes.ts";
import { formatCss, parseCss } from "../../../../src/server/documents/page-css.ts";

it("gives each set of classes one name, with the same rules in the same order", () => {
  const css = parseCss(
    ".a{top:.5px}.b.b:hover{top:1px}@media print{.a:is(.c *)::before{top:2px}}.root{top:3px}.c:not(.none)[href$='.a']{top:4px}",
  );
  const shadow =
    '<template shadowrootmode="open"><i class="a b"></i></template><script>"<i class="a">"</script>';
  const { bodies, css: merged } = mergeClasses(
    [
      `<p title="x > y" class="a hook b">class="a"</p>${shadow}<br class="hook">`,
      '<p class="b a"></p><i class="a"></i><i class="c"></i>',
    ],
    css,
    new Set(["root", "a"]),
  );
  assert.deepEqual(bodies, [
    `<p title="x > y" class="hook s1">class="a"</p>${shadow}<br class="hook">`,
    '<p class="s1"></p><i class="s2"></i><i class="s3"></i>',
  ]);
  assert.equal(
    formatCss(merged),
    ":is(.a,.s1,.s2){top:.5px}.s1.s1:hover{top:1px}@media print{:is(.a,.s1,.s2):is(.s3 *)::before{top:2px}}.root{top:3px}.s3:not(.none)[href$='.a']{top:4px}",
  );
});
