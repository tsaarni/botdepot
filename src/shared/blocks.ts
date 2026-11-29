/** Pure top-level Markdown/MDX block splitter shared between server compiler and React client. */

export function splitMarkdownBlocks(input: string): string[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let current: string[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let openJsxTag: string | null = null;

  const flush = () => {
    const joined = current.join("\n").trim();
    if (joined) blocks.push(joined);
    current = [];
  };

  for (const line of lines) {
    if (fenceChar) {
      current.push(line);
      const closeMatch = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).exec(line);
      if (closeMatch) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (openJsxTag) {
      current.push(line);
      if (line.includes(`</${openJsxTag}>`)) {
        openJsxTag = null;
        flush();
      }
      continue;
    }

    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceOpen) {
      if (current.length > 0 && current[current.length - 1].trim() === "") {
        flush();
      }
      fenceChar = fenceOpen[1][0] as "`" | "~";
      fenceLen = fenceOpen[1].length;
      current.push(line);
      continue;
    }

    if (/^\s*<[A-Z][A-Za-z0-9]*\b[^>]*\/>\s*$/.test(line)) {
      flush();
      blocks.push(line.trim());
      continue;
    }

    const jsxOpen = /^\s*<([A-Z][A-Za-z0-9]*)\b[^>]*>\s*$/.exec(line);
    if (jsxOpen && !line.includes(`</${jsxOpen[1]}>`)) {
      flush();
      openJsxTag = jsxOpen[1];
      current.push(line);
      continue;
    }

    if (line.trim() === "") {
      flush();
      continue;
    }

    current.push(line);
  }

  flush();
  return blocks;
}
