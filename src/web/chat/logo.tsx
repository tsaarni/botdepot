/** The botdepot logo, inline so the antennas and ears that sit on the page follow the theme. */
import * as stylex from "@stylexjs/stylex";
import { theme } from "../style/theme.stylex.ts";

const navy = "#0e1646";
const paper = "#faf8f5";
const box = "#515dc2";

/** Three robots in a box. The parts drawn on the page use `theme.text`; the rest keep fixed colors. */
export function Logo({ style }: { style?: stylex.StyleXStyles }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="38 24 864 627"
      aria-hidden="true"
      {...stylex.props(style)}
    >
      <defs>
        <g id="logo-side" transform="translate(0 12) rotate(-13 245 240)">
          <path d="M245 150v-34" fill="none" {...stylex.props(styles.stroke)} />
          <circle cx="245" cy="104" r="17" stroke="none" {...stylex.props(styles.fill)} />
          <rect
            x="120"
            y="225"
            width="26"
            height="55"
            rx="10"
            stroke="none"
            {...stylex.props(styles.fill)}
          />
          <rect x="140" y="150" width="210" height="260" rx="44" fill={paper} />
          <circle cx="205" cy="222" r="18" fill={navy} stroke="none" />
          <circle cx="288" cy="222" r="18" fill={navy} stroke="none" />
          <path d="M220 262q32 18 65 0" fill="none" strokeWidth="16" />
        </g>
        <g id="logo-half">
          <path d="M115 330 470 350v286l-355-84z" fill={box} strokeLinejoin="miter" />
          <path d="M100 290 466 342 410 462 55 388z" fill={box} strokeLinejoin="miter" />
        </g>
      </defs>
      <g stroke={navy} strokeWidth="22" strokeLinecap="round" strokeLinejoin="round">
        <use href="#logo-side" />
        <use href="#logo-side" transform="matrix(-1 0 0 1 940 0)" />
        <path d="M470 106V66" fill="none" {...stylex.props(styles.stroke)} />
        <circle cx="470" cy="47" r="22" stroke="none" {...stylex.props(styles.fill)} />
        <rect
          x="318"
          y="180"
          width="36"
          height="62"
          rx="14"
          stroke="none"
          {...stylex.props(styles.fill)}
        />
        <rect
          x="586"
          y="180"
          width="36"
          height="62"
          rx="14"
          stroke="none"
          {...stylex.props(styles.fill)}
        />
        <rect x="354" y="106" width="232" height="320" rx="50" fill={paper} />
        <circle cx="418" cy="178" r="19" fill={navy} stroke="none" />
        <circle cx="522" cy="178" r="19" fill={navy} stroke="none" />
        <path d="M425 222q45 26 90 0" fill="none" strokeWidth="18" />
        <use href="#logo-half" />
        <use href="#logo-half" transform="matrix(-1 0 0 1 940 0)" />
      </g>
    </svg>
  );
}

const styles = stylex.create({
  stroke: { stroke: theme.text },
  fill: { fill: theme.text },
});
