/**
 * Writes the README logo files in assets/: `node scripts/logo.ts`. The drawing copies
 * `src/web/chat/logo.tsx` and adds the name beside it, as on the start screen. The robots only
 * blink; the side robots' outer ears are left out, since only a sliver of each shows past the rim.
 */

import { mkdirSync, writeFileSync } from "node:fs";

/** Fixed colors of the box and the robots' faces, the same on every background. */
const colors = {
  outline: "#0e1646",
  face: "#faf8f5",
  box: "#515dc2",
  boxBackLeft: "#3d47a3",
  boxBackRight: "#313a8c",
};

/** The web app's text color for each background: the name, and the antennas and ears that sit on the page. */
const themes = {
  light: { ink: "#11141b" },
  dark: { ink: "#eef1f7" },
};

/** The drawing's own coordinates, from `logo.tsx`. */
const drawing = { x: 38, y: 24, width: 864, height: 627 };

/** The name beside the box, and where the box sits in front of it. */
const wordmark = {
  width: 392,
  height: 96,
  box: { x: 0, y: 4, height: 88 },
  text: `x="136" y="66" font-size="52" font-weight="600" letter-spacing="-1"`,
  font: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
};

/** Each robot blinks on its own rhythm, unless the reader prefers reduced motion. */
const animation = `  <style>
    @media (prefers-reduced-motion: no-preference) {
      .eye { transform-box: fill-box; transform-origin: center; animation: blink ease-in-out infinite; }
      .blink-center { animation-duration: 5.3s; animation-delay: -3.4s; }
      .blink-left { animation-duration: 6.7s; animation-delay: -2s; }
      .blink-right { animation-duration: 7.9s; animation-delay: -4.8s; }
    }
    @keyframes blink {
      0%, 96.5%, 99.5%, 100% { transform: scaleY(1); }
      98% { transform: scaleY(0.08); }
    }
  </style>
`;

/** One side robot, drawn on the left; the right one is its mirror image. */
function sideRobot(ink: string, side: "left" | "right"): string {
  const eye = (cx: number) =>
    `<circle cx="${cx}" cy="222" r="18" fill="${colors.outline}" stroke="none" class="eye blink-${side}"/>`;
  return `<g transform="translate(0 12) rotate(-13 245 240)">
          <path d="M245 150v-34" fill="none" stroke="${ink}"/>
          <circle cx="245" cy="104" r="17" stroke="none" fill="${ink}"/>
          <rect x="140" y="150" width="210" height="260" rx="44" fill="${colors.face}"/>
          ${eye(205)}
          ${eye(288)}
          <path d="M220 262q32 18 65 0" fill="none" stroke-width="16"/>
        </g>`;
}

/** The middle robot, taller than the side ones. */
function centerRobot(ink: string): string {
  const eye = (cx: number) =>
    `<circle cx="${cx}" cy="178" r="19" fill="${colors.outline}" stroke="none" class="eye blink-center"/>`;
  return `<path d="M470 106V66" fill="none" stroke="${ink}"/>
        <circle cx="470" cy="47" r="22" stroke="none" fill="${ink}"/>
        <rect x="318" y="180" width="36" height="62" rx="14" stroke="none" fill="${ink}"/>
        <rect x="586" y="180" width="36" height="62" rx="14" stroke="none" fill="${ink}"/>
        <rect x="354" y="106" width="232" height="320" rx="50" fill="${colors.face}"/>
        ${eye(418)}
        ${eye(522)}
        <path d="M425 222q45 26 90 0" fill="none" stroke-width="18"/>`;
}

/** Three robots in a box, placed at `box` in the wordmark. */
function robotsInBox(ink: string): string {
  const { box } = wordmark;
  const scale = box.height / drawing.height;
  return `  <g transform="translate(${box.x} ${box.y}) scale(${scale.toFixed(5)}) translate(${-drawing.x} ${-drawing.y})">
    <defs>
      <clipPath id="rim">
        <path d="M0 0h940v300L825 340 470 360 115 340 0 300z"/>
      </clipPath>
      <g id="front-half">
        <path d="M115 330 470 350v286l-355-84z" fill="${colors.box}" stroke-linejoin="miter"/>
        <path d="M100 290 466 342 410 462 55 388z" fill="${colors.box}" stroke-linejoin="miter"/>
      </g>
    </defs>
    <g stroke="${colors.outline}" stroke-width="22" stroke-linecap="round" stroke-linejoin="round">
      <path d="M100 290 470 242v113l-370-50z" fill="${colors.boxBackLeft}" stroke="none"/>
      <path d="M840 290 470 242v113l370-50z" fill="${colors.boxBackRight}" stroke="none"/>
      <path d="M470 242v113" fill="none" stroke-width="16"/>
      <path d="M100 290 470 242 840 290" fill="none" stroke-linejoin="miter"/>
      <g clip-path="url(#rim)">
        ${sideRobot(ink, "left")}
        <g transform="matrix(-1 0 0 1 940 0)">
        ${sideRobot(ink, "right")}
        </g>
        ${centerRobot(ink)}
      </g>
      <use href="#front-half"/>
      <use href="#front-half" transform="matrix(-1 0 0 1 940 0)"/>
    </g>
  </g>
`;
}

/** The logo with the name, for a page with a `theme` background. */
function logo(theme: keyof typeof themes): string {
  const { ink } = themes[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wordmark.width} ${wordmark.height}" width="${wordmark.width}" height="${wordmark.height}" role="img" aria-label="botdepot">
  <title>botdepot</title>
${animation}${robotsInBox(ink)}  <text ${wordmark.text} fill="${ink}" font-family="${wordmark.font}">botdepot</text>
</svg>
`;
}

mkdirSync("assets", { recursive: true });
for (const theme of ["light", "dark"] as const) {
  writeFileSync(`assets/logo-text-animated-${theme}.svg`, logo(theme));
}
console.log("Wrote assets/logo-text-animated-light.svg and assets/logo-text-animated-dark.svg");
