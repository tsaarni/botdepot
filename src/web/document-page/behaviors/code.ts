/** Script of an exported page: the wrap and copy buttons of its code cards. */
import { COPIED_MS } from "../../base/controls/use-copy.ts";
import { wrapLabel } from "../../base/format.ts";

/** A card's lines without those a diff shows as removed. */
function linesText(lines: Element): string {
  const cells = lines.querySelectorAll(":not([data-change=remove]) > [data-line-code]");
  // An empty line holds a no-break space, so that it has a height.
  return [...cells].map((cell) => cell.textContent.replace(/^\u00a0$/, "")).join("\n");
}

function name(button: HTMLElement, label: string) {
  button.title = label;
  button.setAttribute("aria-label", label);
}

const { firstElementChild: buttons, lastElementChild: checkIcon } =
  document.querySelector<HTMLTemplateElement>("[data-code-buttons]")?.content ??
  document.createDocumentFragment();

/** Applies to every card that starts the same way, prose wrapped and code not, as in the app. */
const toggles: Record<string, (() => void)[]> = { on: [], off: [] };

for (const mark of document.querySelectorAll<HTMLElement>("[data-behavior~=code]")) {
  const lines = mark.closest("[data-code-card]")?.querySelector<HTMLElement>("[data-wrap]");
  if (!lines || !buttons || !checkIcon) continue;
  const group = buttons.cloneNode(true) as HTMLElement;
  const [wrap, copy] = group.children as unknown as [HTMLElement, HTMLElement];

  const showWrap = () => {
    const on = lines.dataset.wrap === "on";
    wrap.setAttribute("aria-pressed", String(on));
    name(wrap, wrapLabel(on));
  };
  const alike = toggles[lines.dataset.wrap ?? "off"] ?? [];
  alike.push(() => {
    lines.dataset.wrap = lines.dataset.wrap === "on" ? "off" : "on";
    showWrap();
  });
  wrap.onclick = () => {
    for (const toggle of alike) toggle();
  };
  showWrap();

  const { label, text } = mark.dataset;
  const copyIcon = copy.firstElementChild;
  // Browsers have a clipboard only for pages from HTTPS, localhost, or a file.
  if (label && copyIcon && navigator.clipboard) {
    let timer: number | undefined;
    name(copy, label);
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text ?? linesText(lines));
      } catch {
        // The browser refused, so the button does not say "Copied".
        return;
      }
      clearTimeout(timer);
      copy.replaceChildren(checkIcon.cloneNode(true));
      name(copy, "Copied");
      timer = window.setTimeout(() => {
        copy.replaceChildren(copyIcon);
        name(copy, label);
      }, COPIED_MS);
    };
  } else copy.remove();
  mark.replaceWith(group);
}
