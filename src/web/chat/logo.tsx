/** The botdepot logo, inline so the antennas and ears that sit on the page follow the theme. */
import * as stylex from "@stylexjs/stylex";
import { useEffect, useId, useRef, useState } from "react";
import { theme } from "../style/theme.stylex.ts";

const navy = "#0e1646";
const paper = "#faf8f5";
const box = "#515dc2";
const boxBackLeft = "#3d47a3";
const boxBackRight = "#313a8c";

/** Cursor distance (px) from the logo's bounding box that startles the robots into hiding. */
const HIDE_RADIUS = 80;
/** Cursor distance (px) required before the robots feel safe enough to peek back out. */
const SAFE_RADIUS = 100;
/** Pause (ms) after the cursor leaves before the robots tentatively peek over the rim. */
const HESITATE_MS = 550;
/** Time (ms) spent peeking over the rim before rising all the way back out. */
const PEEK_HOLD_MS = 1500;

type Pose = "out" | "hiding" | "peeking";

function distanceToRect(x: number, y: number, rect: DOMRect): number {
  const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
  const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
  return Math.hypot(dx, dy);
}

/** One side robot (drawn on the left; mirrored for the right). */
function SideRobot({ pose, side }: { pose: Pose; side: "left" | "right" }) {
  const motion =
    pose === "hiding"
      ? [styles.sideHiding, side === "left" ? styles.hideDelayLeft : styles.hideDelayRight]
      : pose === "peeking"
        ? [styles.sidePeeking, side === "left" ? styles.peekDelayLeft : styles.peekDelayRight]
        : [styles.robotOut, side === "left" ? styles.outDelayLeft : styles.outDelayRight];
  const eyeBlink = side === "left" ? styles.blinkLeft : styles.blinkRight;

  return (
    <g {...stylex.props(styles.robot, ...motion)}>
      <g transform="translate(0 12) rotate(-13 245 240)">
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
        <circle
          cx="205"
          cy="222"
          r="18"
          fill={navy}
          stroke="none"
          {...stylex.props(styles.eye, eyeBlink)}
        />
        <circle
          cx="288"
          cy="222"
          r="18"
          fill={navy}
          stroke="none"
          {...stylex.props(styles.eye, eyeBlink)}
        />
        <path d="M220 262q32 18 65 0" fill="none" strokeWidth="16" />
      </g>
    </g>
  );
}

/** Three robots in a box. The parts drawn on the page use `theme.text`; the rest keep fixed colors. */
export function Logo({ style }: { style?: stylex.StyleXStyles }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [pose, setPose] = useState<Pose>("out");
  const uid = useId();
  const clipId = `${uid}-clip`;
  const halfId = `${uid}-half`;

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let scared = false;
    let hesitateTimer: number | undefined;
    let emergeTimer: number | undefined;

    function clearTimers() {
      if (hesitateTimer !== undefined) {
        window.clearTimeout(hesitateTimer);
        hesitateTimer = undefined;
      }
      if (emergeTimer !== undefined) {
        window.clearTimeout(emergeTimer);
        emergeTimer = undefined;
      }
    }

    function hide() {
      if (scared) return;
      scared = true;
      clearTimers();
      setPose("hiding");
    }

    function relax() {
      if (!scared) return;
      scared = false;
      clearTimers();
      hesitateTimer = window.setTimeout(() => {
        hesitateTimer = undefined;
        setPose("peeking");
        emergeTimer = window.setTimeout(() => {
          emergeTimer = undefined;
          setPose("out");
        }, PEEK_HOLD_MS);
      }, HESITATE_MS);
    }

    function onPointerMove(e: PointerEvent) {
      if (e.pointerType === "touch") return;
      const el = svgRef.current;
      if (!el) return;
      const dist = distanceToRect(e.clientX, e.clientY, el.getBoundingClientRect());
      if (!scared && dist <= HIDE_RADIUS) {
        hide();
      } else if (scared && dist > SAFE_RADIUS) {
        relax();
      }
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", relax);
    window.addEventListener("blur", relax);
    return () => {
      clearTimers();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", relax);
      window.removeEventListener("blur", relax);
    };
  }, []);

  const centerMotion =
    pose === "hiding"
      ? [styles.centerHiding, styles.hideDelayCenter]
      : pose === "peeking"
        ? [styles.centerPeeking, styles.peekDelayCenter]
        : [styles.robotOut, styles.outDelayCenter];

  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="38 24 864 627"
      aria-hidden="true"
      data-pose={pose}
      {...stylex.props(style)}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M0 0h940v300L825 340 470 360 115 340 0 300z" />
        </clipPath>
        <g id={halfId}>
          <path d="M115 330 470 350v286l-355-84z" fill={box} strokeLinejoin="miter" />
          <path d="M100 290 466 342 410 462 55 388z" fill={box} strokeLinejoin="miter" />
        </g>
      </defs>
      <g stroke={navy} strokeWidth="22" strokeLinecap="round" strokeLinejoin="round">
        <path d="M100 290 470 242v113l-370-50z" fill={boxBackLeft} stroke="none" />
        <path d="M840 290 470 242v113l370-50z" fill={boxBackRight} stroke="none" />
        <path d="M470 242v113" fill="none" strokeWidth="16" />
        <path d="M100 290 470 242 840 290" fill="none" strokeLinejoin="miter" />
        <g clipPath={`url(#${clipId})`}>
          <SideRobot pose={pose} side="left" />
          <g transform="matrix(-1 0 0 1 940 0)">
            <SideRobot pose={pose} side="right" />
          </g>
          <g {...stylex.props(styles.robot, ...centerMotion)}>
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
            <circle
              cx="418"
              cy="178"
              r="19"
              fill={navy}
              stroke="none"
              {...stylex.props(styles.eye, styles.blinkCenter)}
            />
            <circle
              cx="522"
              cy="178"
              r="19"
              fill={navy}
              stroke="none"
              {...stylex.props(styles.eye, styles.blinkCenter)}
            />
            <path d="M425 222q45 26 90 0" fill="none" strokeWidth="18" />
          </g>
        </g>
        <use href={`#${halfId}`} />
        <use href={`#${halfId}`} transform="matrix(-1 0 0 1 940 0)" />
      </g>
    </svg>
  );
}

const blink = stylex.keyframes({
  "0%": { transform: "scaleY(1)" },
  "96.5%": { transform: "scaleY(1)" },
  "98%": { transform: "scaleY(0.08)" },
  "99.5%": { transform: "scaleY(1)" },
  "100%": { transform: "scaleY(1)" },
});

const styles = stylex.create({
  stroke: { stroke: theme.text },
  fill: { fill: theme.text },
  robot: {
    transitionProperty: "transform",
  },
  robotOut: {
    transform: "translate(0px, 0px)",
    transitionDuration: "950ms",
    transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
  centerHiding: {
    transform: "translate(0px, 335px)",
    transitionDuration: "180ms",
    transitionTimingFunction: "cubic-bezier(0.4, 0, 1, 1)",
  },
  sideHiding: {
    transform: "translate(22px, 265px)",
    transitionDuration: "190ms",
    transitionTimingFunction: "cubic-bezier(0.4, 0, 1, 1)",
  },
  centerPeeking: {
    transform: "translate(0px, 135px)",
    transitionDuration: "850ms",
    transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
  sidePeeking: {
    transform: "translate(8px, 60px)",
    transitionDuration: "900ms",
    transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
  hideDelayCenter: { transitionDelay: "0ms" },
  hideDelayLeft: { transitionDelay: "25ms" },
  hideDelayRight: { transitionDelay: "45ms" },
  peekDelayCenter: { transitionDelay: "0ms" },
  peekDelayLeft: { transitionDelay: "180ms" },
  peekDelayRight: { transitionDelay: "300ms" },
  outDelayCenter: { transitionDelay: "0ms" },
  outDelayLeft: { transitionDelay: "140ms" },
  outDelayRight: { transitionDelay: "240ms" },
  eye: {
    transformBox: "fill-box",
    transformOrigin: "center",
    animationName: blink,
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  blinkCenter: {
    animationDuration: "5.3s",
    animationDelay: "-3.4s",
  },
  blinkLeft: {
    animationDuration: "6.7s",
    animationDelay: "-2s",
  },
  blinkRight: {
    animationDuration: "7.9s",
    animationDelay: "-4.8s",
  },
});
