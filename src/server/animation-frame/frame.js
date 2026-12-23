/**
 * Runs one `<Animation>` script inside the sandboxed frame: the stage, the steps, and the helpers
 * of guide `animation`. The page around the frame draws the step buttons and texts; the two talk by
 * `postMessage` (`src/web/ui/diagram/animation-messages.ts`).
 */
(() => {
  const send = (message) => parent.postMessage(message, "*");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tones = ["accent", "warning", "error", "success", "muted"];

  /** What the page sent: `script`, `svg`, `size`, `theme`. */
  let scene;
  /** The reader's choice of each option, by name; kept between runs. */
  const chosen = {};
  let stage = document.getElementById("stage");
  let scale = 1;
  /** Counts runs, so a slow script of an earlier run is ignored. */
  let run = 0;
  let master;
  let steps = [];
  let options = [];
  let now = 0;
  let move;
  /** The timeline of the step being built. */
  let current;

  // ---- Looking things up

  const isElement = (x) => x instanceof Element;
  /** Every node drawn for `target`: an element, an id in the diagram, or an id on the stage. */
  function nodes(target) {
    if (isElement(target)) return [target];
    const id = CSS.escape(String(target));
    const found = [...stage.querySelectorAll(`[data-id="${id}"], [id="${id}"]`)];
    if (found.length) return found;
    const ids = [...stage.querySelectorAll("[data-id], .item[id]")].map(
      (e) => e.dataset.id || e.id,
    );
    throw new Error(
      `Nothing on the stage has the id "${target}". Ids: ${[...new Set(ids)].join(", ") || "none"}.`,
    );
  }
  const el = (target) => nodes(target)[0];
  /** Ids separated by spaces, an element, or an array of either. */
  const list = (targets) =>
    [targets].flat().flatMap((t) => (typeof t === "string" ? t.split(/\s+/).filter(Boolean) : [t]));

  /** Bring the step being built to its end, so positions are read as the reader will see them. */
  function settle() {
    if (current) current.totalTime(current.totalDuration());
  }
  function toStage(x, y) {
    const r = stage.getBoundingClientRect();
    return { x: (x - r.left) / scale, y: (y - r.top) / scale };
  }
  /** The part of an element that has its shape: a box without its badge, or a line without its label. */
  const shapeOf = (e) => e.querySelector?.(":scope > .body, :scope > .edge, :scope > .line") ?? e;
  function center(target) {
    settle();
    const r = shapeOf(el(target)).getBoundingClientRect();
    return toStage(r.left + r.width / 2, r.top + r.height / 2);
  }
  /** `[x, y]`, `{x, y}`, an id, or an element, as a point. */
  function point(at) {
    if (Array.isArray(at)) return { x: at[0], y: at[1] };
    if (at && !isElement(at) && typeof at === "object") return { x: at.x, y: at.y };
    return center(at);
  }

  // ---- Colors, resolved to values since GSAP cannot tween custom properties of the theme

  const color = (name) => scene.theme[name] ?? name;
  function mix(a, b, share) {
    const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const [p, q] = [rgb(a), rgb(b)];
    return `rgb(${p.map((v, i) => Math.round(v * share + q[i] * (1 - share))).join(",")})`;
  }
  function paint(name) {
    if (name === "muted")
      return { line: color("border"), fill: color("surface"), ink: color("textMuted") };
    if (!tones.includes(name) && !/^category[1-4]$/.test(name))
      throw new Error(
        `There is no tone "${name}". Tones: ${tones.join(", ")}, category1 to category4, plain.`,
      );
    const line = color(name);
    return { line, fill: scene.theme[`${name}Surface`] ?? mix(line, color("surface"), 0.2) };
  }

  // ---- Adding to the stage

  /** Things added inside a step appear in that step, not before. */
  function appear(e, start) {
    if (!current) return;
    gsap.set(e, { autoAlpha: 0 });
    current.to(e, { autoAlpha: 1, duration: 0.3 }, start);
  }
  /** `at` is where, moved by `dx` and `dy`; `start` is when, inside a step. */
  function put(e, { at, dx = 0, dy = 0, size, id, tone: name, start } = {}) {
    const p = point(at ?? [scene.size.width / 2, scene.size.height / 2]);
    e.classList.add("item");
    // What focus() dims; GSAP needs a first value to start from.
    e.style.filter = "opacity(1)";
    if (id) e.id = id;
    if (size) Object.assign(e.style, { width: `${size[0]}px`, height: `${size[1]}px` });
    if (name) {
      const { line, fill, ink } = paint(name);
      const box = { borderColor: line, backgroundColor: fill, ...(ink ? { color: ink } : {}) };
      Object.assign(e.style, e.matches(".text, .icon-item") ? { color: ink ?? line } : box);
    }
    stage.append(e);
    gsap.set(e, { xPercent: -50, yPercent: -50, x: p.x + dx, y: p.y + dy });
    appear(e, start);
    return e;
  }
  /** Adds `html` centered at `at`, and returns its element. */
  function add(html, options = {}) {
    const e = document.createElement("div");
    if (options.class) e.className = options.class;
    e.innerHTML = html;
    return put(e, options);
  }
  function labeled(cls, text, options) {
    const e = document.createElement("div");
    e.className = cls;
    const label = document.createElement("div");
    label.className = "label";
    const span = document.createElement("span");
    span.textContent = text;
    label.append(span);
    e.append(label);
    return put(e, options);
  }
  /** A Lucide icon; the server sends those the script names. */
  function icon(name, options = {}) {
    const body = scene.icons[name];
    if (!body) throw new Error(`icon("${name}") needs a Lucide name, written as text in the call.`);
    const e = document.createElement("div");
    e.className = "icon-item";
    e.innerHTML = `<svg viewBox="0 0 24 24" width="100%" height="100%">${body}</svg>`;
    return put(e, { size: [28, 28], ...options });
  }
  const box = (text, options) => labeled("box", text, options);
  const token = (text, options) => labeled("token", text, options);
  const text = (content, options) => labeled("text", content, options);

  // ---- Movements. Each adds to the step being built; `start` is a GSAP position such as "<".

  /**
   * Adds `build`'s tweens as one unit, so `start: "<"` starts with the whole of the one before.
   * Outside a step it applies at once, which sets up the first picture.
   */
  function together(start, build) {
    const part = gsap.timeline();
    build(part);
    if (current) current.add(part, start);
    else part.progress(1);
  }

  /** Points along `route`, in `parts` equal parts: an edge id either way round, or `a->b` without an edge. */
  function way(route, parts = 24) {
    settle();
    const line = (id) => stage.querySelector(`[data-id="${CSS.escape(id)}"] > .line`);
    const ends = /^(.*\S)\s*->\s*(\S.*)$/.exec(route);
    const [from, to] = ends ? [ends[1], ends[2]] : [];
    const forward = line(ends ? `${from}->${to}` : route);
    const path = forward ?? (ends && line(`${to}->${from}`));
    if (!path) {
      if (!ends) nodes(route);
      const [a, b] = [center(from), center(to)];
      return Array.from({ length: parts + 1 }, (_, i) => ({
        x: a.x + ((b.x - a.x) * i) / parts,
        y: a.y + ((b.y - a.y) * i) / parts,
      }));
    }
    const matrix = path.getScreenCTM();
    const length = path.getTotalLength();
    const points = Array.from({ length: parts + 1 }, (_, i) => {
      const p = path.getPointAtLength((length * i) / parts).matrixTransform(matrix);
      return toStage(p.x, p.y);
    });
    return forward ? points : points.reverse();
  }
  /** The point `share` of the way along `route`. */
  const along = (route, share = 0.5) => way(route)[Math.round(24 * share)];
  /**
   * How many of `points` a token travels to stop just before the box it goes to, so it covers
   * neither the box nor its label. All of them when `route` names no box at its end.
   */
  function stopBefore(route, points, e) {
    const to = /->\s*(\S.*)$/.exec(route)?.[1];
    // A second edge between the same boxes has an id such as `a->b-2`.
    const id = [to, to?.replace(/-\d+$/, "")].find(
      (x) => x && stage.querySelector(`[data-id="${CSS.escape(x)}"], [id="${CSS.escape(x)}"]`),
    );
    if (!id) return points.length;
    const r = shapeOf(el(id)).getBoundingClientRect();
    const [a, b] = [toStage(r.left, r.top), toStage(r.right, r.bottom)];
    const [w, h] = [e.offsetWidth / 2 + 6, e.offsetHeight / 2 + 6];
    const covers = (p) => p.x > a.x - w && p.x < b.x + w && p.y > a.y - h && p.y < b.y + h;
    const first = points.findIndex((p, i) => i > 0 && covers(p));
    return first < 0 ? points.length : first;
  }
  /**
   * Moves a labeled token along `route` and leaves it beside the receiver, or at the share `stop`
   * of the way. `fade` removes it on arrival. Returns the token.
   */
  function sendToken(
    route,
    label = "",
    { start, tone: name, id, dx = 0, dy = 0, duration = 0.9, fade: gone = false, stop } = {},
  ) {
    if (!current) throw new Error("send() goes inside step(text, () => { ... }).");
    const points = way(route, 96).map((p) => ({ x: p.x + dx, y: p.y + dy }));
    const step = current;
    // The token fades in with its own movement, so it is added as if outside the step.
    current = undefined;
    const e = labeled("token", label, { at: points[0], tone: name, id });
    current = step;
    const count = stop === undefined ? stopBefore(route, points, e) : Math.round(96 * stop) + 1;
    const shown = points.slice(0, Math.max(2, count));
    gsap.set(e, { autoAlpha: 0 });
    together(start, (part) => {
      part.to(e, { autoAlpha: 1, duration: 0.2 }, 0);
      part.to(
        e,
        {
          keyframes: { x: shown.map((p) => p.x), y: shown.map((p) => p.y), easeEach: "none" },
          ease: "power1.inOut",
          duration,
        },
        0.1,
      );
      if (gone) part.to(e, { autoAlpha: 0, duration: 0.2 });
    });
    return e;
  }

  /** Moves an element so its center is at `to`. */
  function moveTo(
    target,
    to,
    { start, dx = 0, dy = 0, duration = 0.7, ease = "power2.inOut" } = {},
  ) {
    const from = center(target);
    const p = point(to);
    together(start, (part) => {
      part.to(nodes(target), {
        x: `+=${p.x + dx - from.x}`,
        y: `+=${p.y + dy - from.y}`,
        duration,
        ease,
      });
    });
  }
  const fade =
    (autoAlpha) =>
    (targets, { start, duration = 0.35 } = {}) =>
      together(start, (part) => {
        part.to(list(targets).flatMap(nodes), { autoAlpha, duration }, 0);
      });

  /** Colors elements; "plain" gives back their first color. */
  function tone(targets, name, { start, duration = 0.35 } = {}) {
    settle();
    const to = name === "plain" ? undefined : paint(name);
    together(start, (part) => {
      const set = (node, property, value) => {
        node.plain ??= {};
        node.plain[property] ??= getComputedStyle(node)[property];
        if (node.plain[property] === "none") return;
        part.to(node, { [property]: value ?? node.plain[property], duration }, 0);
      };
      for (const e of list(targets).flatMap(nodes)) {
        if (e instanceof HTMLElement) {
          if (e.matches(".text, .icon-item")) set(e, "color", to?.ink ?? to?.line);
          else {
            set(e, "color", to?.ink);
            set(e, "borderColor", to?.line);
            set(e, "backgroundColor", to?.fill);
          }
          continue;
        }
        for (const node of e.querySelectorAll(
          ":scope > :is(.body, .line, .open, .detail, .edge, .tab)",
        ))
          set(node, "stroke", to?.line);
        for (const node of e.querySelectorAll(":scope > .body")) set(node, "fill", to?.fill);
        for (const node of e.querySelectorAll(":scope > .head")) set(node, "fill", to?.line);
        for (const node of e.querySelectorAll(":scope > .t")) set(node, "fill", to?.ink);
      }
    });
  }

  /** Changes the label of an element; the old one fades into the new one. */
  function set(target, value, { start, duration = 0.35 } = {}) {
    settle();
    const e = el(target);
    let old;
    let fresh;
    if (e instanceof HTMLElement) {
      const label = e.querySelector(".label") ?? e;
      old = [...label.children].filter((s) => s.tagName === "SPAN");
      if (!old.length) throw new Error("set() changes a box, token, text, or diagram element.");
      fresh = old[old.length - 1].cloneNode();
      fresh.textContent = value;
      label.append(fresh);
    } else {
      const all = [...e.querySelectorAll(":scope > text")];
      const main = all.filter((t) => t.matches(".t, .b") && !t.matches(".halo"));
      if (!main.length) throw new Error(`"${target}" has no label to change.`);
      // A label's lines, or the one line an earlier set() left.
      const lines = e.label ?? main;
      old = e.label ? lines : all.filter((t) => t.matches(".t, .b, .halo"));
      fresh = lines[0].cloneNode();
      const ys = lines.map((l) => Number(l.getAttribute("y")));
      fresh.setAttribute("y", (Math.min(...ys) + Math.max(...ys)) / 2);
      fresh.textContent = value;
      e.append(fresh);
      e.label = [fresh];
      const room = shapeOf(e).getBBox().width - 16;
      const width = fresh.getComputedTextLength();
      if (e.classList.contains("shape") && !e.classList.contains("bare") && width > room)
        fresh.setAttribute("font-size", Number(fresh.getAttribute("font-size")) * (room / width));
    }
    gsap.set(fresh, { autoAlpha: 0 });
    together(start, (part) => {
      part.to(old, { autoAlpha: 0, duration }, 0).to(fresh, { autoAlpha: 1, duration }, 0);
    });
  }

  const origin = { transformOrigin: "50% 50%" };
  const pulse = (targets, { start } = {}) =>
    together(start, (part) => {
      part.to(list(targets).flatMap(nodes), {
        ...origin,
        keyframes: { scale: [1, 1.1, 1] },
        duration: 0.5,
      });
    });
  const shake = (targets, { start } = {}) =>
    together(start, (part) => {
      const x = ["+=0", "-=6", "+=12", "-=10", "+=6", "-=2"];
      for (const [i, dx] of x.entries())
        part.to(list(targets).flatMap(nodes), { x: dx, duration: 0.07, ease: "none" }, i * 0.07);
    });
  /** Dims everything but `targets`; without targets, brings all back. */
  function focus(targets, { start, duration = 0.35 } = {}) {
    settle();
    const keep = new Set(targets === undefined ? [] : list(targets).flatMap(nodes));
    // An edge stays with its two ends, as in a diagram's steps.
    const lit = new Set([...keep].map((e) => e.dataset.id));
    for (const e of stage.querySelectorAll(".wire[data-id]")) {
      const ends = /^(.+?)->(.+?)(-\d+)?$/.exec(e.dataset.id);
      if (ends && lit.has(ends[1]) && lit.has(ends[2])) keep.add(e);
    }
    const all = [...stage.querySelectorAll("[data-id], .item")];
    together(start, (part) => {
      for (const e of all) {
        const dim = targets !== undefined && !keep.has(e);
        // Neither way touches the element's own opacity, which show() and hide() change.
        if (e.matches(".item")) {
          if (gsap.getProperty(e, "visibility") !== "hidden")
            part.to(e, { filter: `opacity(${dim ? 0.3 : 1})`, duration }, 0);
          continue;
        }
        for (const child of e.children.length ? e.children : [e]) {
          if (gsap.getProperty(child, "visibility") === "hidden") continue;
          part.to(child, { opacity: dim ? 0.3 : 1, duration }, 0);
        }
      }
    });
  }

  // ---- Steps

  function step(say, build) {
    if (current) throw new Error("A step cannot hold another step.");
    const tl = gsap.timeline({ paused: true, defaults: { duration: 0.6, ease: "power2.inOut" } });
    current = tl;
    try {
      const result = build?.(tl);
      if (result instanceof Promise)
        throw new Error("A step cannot be async. Load what it needs before the first step.");
    } finally {
      current = undefined;
    }
    if (tl.totalDuration() > 600)
      throw new Error(
        'A step cannot repeat forever. Give it "repeat: 3", or loop outside the steps.',
      );
    if (tl.duration() < 0.05) tl.to({}, { duration: 0.05 }, 0);
    // The gap lets the timeline go to before the step, which undoes even its first set().
    const start = master.duration() + 0.01;
    master.add(tl.paused(false), start);
    const end = master.duration();
    master.time(end);
    steps.push({ say: String(say), start, end });
  }
  /** Shows step `n`, 0 for the start. The next step plays; any other place is reached quickly. */
  function go(n) {
    if (!master || !Number.isInteger(n) || n < 0 || n > steps.length || n === now) return;
    const restAt = (i) => (i === 0 ? 0 : steps[i - 1].end);
    const wasAt = now;
    move?.kill();
    now = n;
    send({ type: "at", step: now });
    if (calm) return void master.time(restAt(n));
    if (n > wasAt) master.time(Math.max(restAt(n - 1), 0));
    const duration = n > wasAt ? restAt(n) - restAt(n - 1) : 0.4;
    move = master.tweenTo(restAt(n), { duration, ease: n > wasAt ? "none" : "power2.out" });
  }

  /** A choice the page shows as buttons; choosing runs the script again. Returns the chosen value. */
  function option(name, values) {
    if (!Array.isArray(values) || !values.length)
      throw new Error(`option("${name}") needs an array of values.`);
    const value = values.find((v) => String(v) === chosen[name]) ?? values[0];
    options.push({ name: String(name), values: values.map(String), value: String(value) });
    return value;
  }

  // ---- Running

  function fail(error) {
    const at = /animation\.js:(\d+)/.exec(error?.stack ?? "");
    const line = at ? Number(at[1]) - 1 : undefined;
    send({
      type: "error",
      message: String(error?.message ?? error),
      ...(line > 0 ? { line } : {}),
    });
  }
  function fit() {
    scale = innerWidth ? innerWidth / scene.size.width : 1;
    stage.style.transform = `scale(${scale})`;
  }
  function clear() {
    move?.kill();
    for (const tween of gsap.globalTimeline.getChildren()) tween.kill();
    // A new element also drops the listeners a script put on the stage.
    const fresh = stage.cloneNode();
    stage.replaceWith(fresh);
    stage = fresh;
    steps = [];
    options = [];
    current = undefined;
  }
  function start() {
    const { width, height } = scene.size;
    const at = now;
    const own = ++run;
    clear();
    for (const [name, value] of Object.entries(scene.theme)) {
      document.documentElement.style.setProperty(`--${name}`, value);
      document.documentElement.style.setProperty(`--diagram-${name}`, value);
    }
    Object.assign(stage.style, { width: `${width}px`, height: `${height}px` });
    if (scene.svg) {
      const holder = document.createElement("div");
      holder.className = "diagram";
      holder.innerHTML = scene.svg;
      stage.append(holder);
      const svg = holder.firstElementChild;
      Object.assign(holder.style, {
        left: `${(width - svg.width.baseVal.value) / 2}px`,
        top: `${(height - svg.height.baseVal.value) / 2}px`,
      });
      svg.style.overflow = "visible";
      // A link would take the frame away from the animation.
      holder.addEventListener("click", (e) => e.target.closest("a") && e.preventDefault());
    }
    fit();
    master = gsap.timeline({ paused: true });
    globalThis.runAnimation = (body) => {
      const only =
        (fn) =>
        (...args) => {
          if (own !== run) throw new DOMException("The animation started again.", "AbortError");
          return fn(...args);
        };
      const api = { stage, width, height, el, center, along, color, gsap };
      const verbs = {
        step,
        option,
        add,
        icon,
        box,
        token,
        text,
        send: sendToken,
        move: moveTo,
        show: fade(1),
        hide: fade(0),
        tone,
        set,
        pulse,
        shake,
        focus,
      };
      for (const [name, fn] of Object.entries(verbs)) api[name] = only(fn);
      body(api).then(
        () => {
          if (own !== run) return;
          master.time(0);
          now = 0;
          send({ type: "ready", steps: steps.map((s) => s.say), options });
          if (at && at <= steps.length) {
            now = at;
            master.time(steps[at - 1].end);
          }
          send({ type: "at", step: now });
        },
        (error) => own === run && error?.name !== "AbortError" && fail(error),
      );
    };
    const names =
      "stage, width, height, el, center, along, color, gsap, step, option, add, icon, box, token, text, send, move, show, hide, tone, set, pulse, shake, focus";
    const script = document.createElement("script");
    script.textContent = `runAnimation(async function ({ ${names} }) {\n${scene.script}\n});\n//# sourceURL=animation.js`;
    document.body.append(script);
    script.remove();
  }

  addEventListener("error", (e) => {
    const line = e.filename?.endsWith("animation.js") ? e.lineno - 1 : 0;
    if (e.error?.name === "AbortError") return;
    send({
      type: "error",
      message: String(e.error?.message ?? e.message),
      ...(line > 0 ? { line } : {}),
    });
  });
  addEventListener("unhandledrejection", (e) => fail(e.reason));
  addEventListener("resize", () => scene && fit());
  addEventListener("keydown", (e) => {
    if (e.target.closest?.("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight") go(now + 1);
    else if (e.key === "ArrowLeft") go(now - 1);
    else return;
    e.preventDefault();
  });
  addEventListener("message", async (e) => {
    if (e.source !== parent) return;
    const message = e.data;
    if (message.type === "scene") {
      scene = message;
      if (typeof gsap === "undefined") {
        send({
          type: "error",
          message: "GSAP did not load. Animations need access to cdn.jsdelivr.net.",
        });
        return;
      }
      await Promise.all(
        ["600 13px 'Inter Variable'", "600 12px 'JetBrains Mono Variable'"].map((f) =>
          document.fonts.load(f),
        ),
      );
      start();
    } else if (message.type === "go") go(message.step);
    else if (message.type === "option") {
      chosen[message.name] = message.value;
      now = 0;
      start();
    }
  });
  send({ type: "hello" });
})();
