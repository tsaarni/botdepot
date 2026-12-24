/** The links in a drawn diagram's SVG, for the document check and the export. */

const LINK = /<a href="([^"]*)">(.*?)<\/a>/gs;

/** The link targets in a diagram's `svg`, as written in its source. */
export function svgLinks(svg: string): string[] {
  return [...svg.matchAll(LINK)].map(([, href = ""]) => unescapeXml(href));
}

/** `svg` with each link going to `resolve(target)`, or as plain text where that is undefined. */
export function mapSvgLinks(svg: string, resolve: (href: string) => string | undefined): string {
  return svg.replace(LINK, (_, written: string, content: string) => {
    const href = resolve(unescapeXml(written));
    if (href !== undefined) {
      const tab = /^https?:/i.test(href) ? ' target="_blank" rel="noreferrer"' : "";
      return `<a href="${escapeXml(href)}"${tab}>${content}</a>`;
    }
    // The renderer marks a link's text `lk` and draws its underline.
    return content.replace(/<path class="ul"[^>]*\/>/g, "").replaceAll('class="lk', 'class="t');
  });
}

function unescapeXml(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
