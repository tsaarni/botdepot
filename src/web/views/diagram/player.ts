/**
 * Plays the recording of an animation: which moment of it shows when. The app's figure and the
 * script of an exported page both use it.
 */
import { eased, endOf, stageAt } from "../../../figure/motion.ts";
import type { Ease, RecordedRun, Recording } from "../../../figure/recording.ts";
import { StageView } from "./stage-view.ts";

/** How long the way back to an earlier step takes, in seconds. */
const BACK = 0.4;
/** The most that passes between two frames, so that a slow or paused page skips nothing. */
const LONGEST_FRAME = 0.1;

export interface Player {
  /**
   * Leads to the picture after `count` steps of `run`: plays the last of them, also when it shows
   * already, or goes back to it quickly. A change of run, and any step for a reader who wants less
   * motion, shows at once.
   */
  go: (run: RecordedRun, count: number) => void;
  /** Ends any movement. */
  stop: () => void;
}

/** Plays `recording` on its stage in `root`, which shows the start of the first run. `host` is what the reader sees of it. */
export function createPlayer(host: Element, root: ParentNode, recording: Recording): Player {
  const view = new StageView(root, recording);
  let run = recording.runs[0] as RecordedRun;
  /** The seconds from the first picture of the run to what shows. */
  let time = 0;
  let count = 0;
  let move: { from: number; to: number; seconds: number; ease: Ease; passed: number } | undefined;
  let frame = 0;

  const show = (at: number) => {
    time = at;
    view.show(stageAt(recording, run, at));
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  /** A browser gives a hidden page no frames, so it pauses there by itself. */
  const play = (before?: number) => {
    frame = requestAnimationFrame((now) => {
      frame = 0;
      if (!move) return;
      move.passed += Math.min((now - (before ?? now)) / 1000, LONGEST_FRAME);
      const share = move.passed / move.seconds;
      if (share >= 1) {
        const { to } = move;
        stop();
        show(to);
        return;
      }
      show(move.from + (move.to - move.from) * eased(move.ease, share));
      play(now);
    });
  };
  const seen = new IntersectionObserver((entries) => {
    if (!entries.at(-1)?.isIntersecting) pause();
    else if (!frame && move) play();
  });
  const stop = () => {
    pause();
    move = undefined;
    seen.disconnect();
  };

  return {
    stop,
    go: (nextRun, next) => {
      const isJump = nextRun !== run || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const isBack = next < count || next === 0;
      stop();
      run = nextRun;
      count = next;
      const to = endOf(recording, run, next);
      const from = isBack ? time : endOf(recording, run, next - 1);
      if (isJump || from === to) return show(to);
      move = isBack
        ? { from, to, seconds: BACK, ease: "power2.out", passed: 0 }
        : { from, to, seconds: to - from, ease: "none", passed: 0 };
      show(from);
      seen.observe(host);
    },
  };
}
