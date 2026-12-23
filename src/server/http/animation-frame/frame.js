/**
 * Runs one animation's script inside the sandboxed frame: the stage, the steps, and the helpers
 * of guide `agent-animation`. The page around the frame draws the step buttons and texts; the two talk by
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
  /** What follows other things on the stage: each draws one line or mark where its ends are now. */
  let followers = [];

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
    redraw();
  }
  function redraw() {
    for (const follow of followers) follow();
  }
  function toStage(x, y) {
    const r = stage.getBoundingClientRect();
    return { x: (x - r.left) / scale, y: (y - r.top) / scale };
  }
  /** The part of an element that has its shape: a box without its badge, or a line without its label. */
  const shapeOf = (e) => e.querySelector?.(":scope > .body, :scope > .edge, :scope > .line") ?? e;
  function center(target) {
    settle();
    return middle(target);
  }
  /** `center` as the stage is at this moment. */
  function middle(target) {
    const { x1, y1, x2, y2 } = bounds(target);
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }
  function bounds(target) {
    const r = shapeOf(el(target)).getBoundingClientRect();
    const [a, b] = [toStage(r.left, r.top), toStage(r.right, r.bottom)];
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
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

  /** A circle; `size` is its diameter. */
  function circle({ size = 34, ...options } = {}) {
    const e = document.createElement("div");
    e.className = "circle";
    return put(e, { ...options, size: [size, size] });
  }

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
    return trace(route, parts);
  }
  /** `way` as the stage is at this moment. Empty for a line that is not drawn yet. */
  function trace(route, parts) {
    const line = (id) => stage.querySelector(`[data-id="${CSS.escape(id)}"] > .line`);
    const ends = /^(.*\S)\s*->\s*(\S.*)$/.exec(route);
    const [from, to] = ends ? [ends[1], ends[2]] : [];
    const forward = line(ends ? `${from}->${to}` : route);
    const path = forward ?? (ends && line(`${to}->${from}`));
    if (!path) {
      if (!ends) nodes(route);
      const [a, b] = [middle(from), middle(to)];
      return Array.from({ length: parts + 1 }, (_, i) => ({
        x: a.x + ((b.x - a.x) * i) / parts,
        y: a.y + ((b.y - a.y) * i) / parts,
      }));
    }
    if (!path.getAttribute("d")) return [];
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
    const { x1, y1, x2, y2 } = bounds(id);
    const [w, h] = [e.offsetWidth / 2 + 6, e.offsetHeight / 2 + 6];
    const covers = (p) => p.x > x1 - w && p.x < x2 + w && p.y > y1 - h && p.y < y2 + h;
    const first = points.findIndex((p, i) => i > 0 && covers(p));
    return first < 0 ? points.length : first;
  }
  /**
   * Moves a labeled token along `route` and leaves it beside the receiver, or at the share `stop`
   * of the way, until `hide` removes it. Returns the token.
   */
  function sendToken(
    route,
    label = "",
    { start, tone: name, id, dx = 0, dy = 0, duration = 0.9, stop } = {},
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
    });
    return e;
  }

  /**
   * The control point of a curve from `a` to `b` that runs `bend` units left of the straight line
   * at its middle, as `bend` curves an edge of a diagram.
   */
  function control(a, b, bend) {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return {
      x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend * 2,
      y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend * 2,
    };
  }
  /**
   * The point at the share `u` of the curve from `a` to `b` with the control point `k`. With `v`,
   * the control point of the piece of the curve between `u` and `v`.
   */
  const blend = (a, k, b, u, v = u) => {
    const [p, q, r] = [(1 - u) * (1 - v), u * (1 - v) + v * (1 - u), u * v];
    return { x: a.x * p + k.x * q + b.x * r, y: a.y * p + k.y * q + b.y * r };
  };

  /** Adds to `part`, at its start, the movement of `target` from `from` to `to`. */
  function travel(part, target, from, to, { bend, duration, ease }) {
    const k = control(from, to, bend);
    const points = Array.from({ length: 25 }, (_, i) => blend(from, k, to, i / 24));
    for (const node of nodes(target)) {
      // A diagram element's x and y count from its own place, not from the stage's corner.
      const [x, y] = ["x", "y"].map((axis) => Number(gsap.getProperty(node, axis)));
      const keyframes = {
        x: points.map((p) => x + p.x - from.x),
        y: points.map((p) => y + p.y - from.y),
        easeEach: "none",
      };
      part.to(node, { keyframes, duration, ease }, 0);
    }
  }
  /** Moves an element so its center is at `to`, curving `bend` units left of the straight way. */
  function moveTo(
    target,
    to,
    { start, dx = 0, dy = 0, bend = 0, duration = 0.7, ease = "power2.inOut" } = {},
  ) {
    const from = center(target);
    const p = point(to);
    const end = { x: p.x + dx, y: p.y + dy };
    together(start, (part) => travel(part, target, from, end, { bend, duration, ease }));
  }
  /** Two elements trade places. Each curves to its own left, so they pass without touching. */
  function swap(a, b, { start, bend, duration = 0.9, ease = "power2.inOut" } = {}) {
    const [p, q] = [center(a), center(b)];
    const how = { bend: bend ?? Math.hypot(q.x - p.x, q.y - p.y) / 4, duration, ease };
    together(start, (part) => {
      travel(part, a, p, q, how);
      travel(part, b, q, p, how);
    });
  }

  // ---- Lines, drawn with the classes of a diagram's edges, so every helper treats them alike

  function svgPart(parent, tag, attributes) {
    const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) e.setAttribute(name, value);
    parent.append(e);
    return e;
  }
  /** A group for a line or mark, above the diagram and below what the script adds. */
  function wire(id) {
    let layer = stage.querySelector(":scope > .lines");
    if (!layer) {
      layer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      layer.classList.add("lines");
      const diagram = stage.querySelector(":scope > .diagram");
      if (diagram) diagram.after(layer);
      else stage.prepend(layer);
    }
    return svgPart(layer, "g", { class: "wire", "data-id": id });
  }
  function colorLine(e, name) {
    if (!name) return;
    const { line } = paint(name);
    for (const node of e.querySelectorAll(".line, .open")) node.style.stroke = line;
    for (const node of e.querySelectorAll(".head")) node.style.fill = line;
  }
  const cross = ({ x, y }, r = 6) =>
    `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`;

  /**
   * Draws a line from `from` to `to`, which are ids, elements, or points. It keeps to its ends when
   * they move. `stop` ends it at that share of the way with a cross. Returns the line.
   */
  function connect(
    from,
    to,
    { start, id, tone: name, label, dashed, head = true, stop, bend = 0, duration = 0.7 } = {},
  ) {
    settle();
    const isId = (x) => typeof x === "string";
    const lines = stage.querySelectorAll(".lines > .wire").length;
    const own = id ?? (isId(from) && isId(to) ? `${from}->${to}` : `line-${lines + 1}`);
    if (stage.querySelector(`[data-id="${CSS.escape(own)}"]`))
      throw new Error(`There is already a line "${own}". Give this one another id.`);
    const isPoint = (x) => !isElement(x) && typeof x === "object";
    const [fixedFrom, fixedTo] = [from, to].map((x) => isPoint(x) && point(x));
    for (const x of [from, to]) if (!isPoint(x)) el(x);

    const e = wire(own);
    const line = svgPart(e, "path", { class: dashed ? "line dashed" : "line" });
    const tip =
      stop !== undefined
        ? svgPart(e, "path", { class: "open" })
        : head && svgPart(e, "polygon", { class: "head" });
    colorLine(e, name);
    if (label) {
      const look = { "font-size": 12, "font-weight": 500, "text-anchor": "middle" };
      for (const cls of ["halo", "b"])
        svgPart(e, "text", {
          ...look,
          class: `${cls} sans`,
          "dominant-baseline": "central",
        }).textContent = label;
    }
    const drawn = { share: 0 };

    const inside = (p, box) => box && p.x > box.x1 && p.x < box.x2 && p.y > box.y1 && p.y < box.y2;
    followers.push(() => {
      const [boxA, boxB] = [fixedFrom ? null : bounds(from), fixedTo ? null : bounds(to)];
      const [a, b] = [fixedFrom || middle(from), fixedTo || middle(to)];
      const k = control(a, b, bend);
      const at = (t) => blend(a, k, b, t);
      // The line shows from where it leaves the first box to where it meets the second.
      let [first, last] = [0, 1];
      while (first < 1 && inside(at(first), boxA)) first += 0.005;
      while (last > first && inside(at(last), boxB)) last -= 0.005;
      const middlePoint = at((first + last) / 2);
      for (const t of e.querySelectorAll("text")) {
        t.setAttribute("x", middlePoint.x);
        t.setAttribute("y", middlePoint.y);
      }
      const end = first + (last - first) * (stop ?? 1) * drawn.share;
      const p = at(end);
      const back = at(Math.max(first, end - 0.01));
      const length = Math.hypot(p.x - back.x, p.y - back.y);
      if (!length) {
        line.setAttribute("d", "");
        tip?.setAttribute?.(stop === undefined ? "points" : "d", "");
        return;
      }
      const s = at(first);
      const c = blend(a, k, b, first, end);
      // The head as `render.ts` draws it: a tip, two barbs, and a notch the line ends in.
      const size = Math.min(10, Math.hypot(p.x - s.x, p.y - s.y) * 0.6);
      const [ux, uy] = [(p.x - back.x) / length, (p.y - back.y) / length];
      const behind = (far, side) => ({
        x: p.x - ux * far - uy * side,
        y: p.y - uy * far + ux * side,
      });
      const shown = stop === undefined && head ? behind(size * 0.55, 0) : p;
      line.setAttribute("d", `M${s.x} ${s.y}Q${c.x} ${c.y} ${shown.x} ${shown.y}`);
      if (stop !== undefined) tip.setAttribute("d", drawn.share > 0.98 ? cross(p) : "");
      else if (head) {
        const corners = [p, behind(size, 4), behind(size * 0.72, 0), behind(size, -4)];
        tip.setAttribute("points", corners.map((q) => `${q.x},${q.y}`).join(" "));
      }
    });
    const labels = e.querySelectorAll("text");
    if (labels.length) gsap.set(labels, { autoAlpha: 0 });
    together(start, (part) => {
      part.to(drawn, { share: 1, duration, ease: "power1.inOut" }, 0);
      if (labels.length) part.to(labels, { autoAlpha: 1, duration: 0.3 }, duration / 2);
    });
    redraw();
    return e;
  }

  /**
   * Draws the SVG path `d`, in units of the stage. Inside a step the outline draws itself, or fades
   * in when it is dashed. Returns the shape.
   */
  function draw(d, { start, id, tone: name, fill = false, dashed, duration = 0.7 } = {}) {
    const own = id ?? `shape-${stage.querySelectorAll(".lines > .wire").length + 1}`;
    if (stage.querySelector(`[data-id="${CSS.escape(own)}"], [id="${CSS.escape(own)}"]`))
      throw new Error(`There is already something with the id "${own}". Give this shape another.`);
    const e = wire(own);
    const cls = ["body", fill && "filled", dashed && "dashed"].filter(Boolean).join(" ");
    const path = svgPart(e, "path", { class: cls, d });
    const length = path.getTotalLength();
    if (!length)
      throw new Error(`draw() needs an SVG path, such as "M100 80 L200 80", not "${d}".`);
    if (name) {
      const to = paint(name);
      path.style.stroke = to.line;
      if (fill) path.style.fill = to.fill;
    }
    if (dashed) appear(e, start);
    else if (current) {
      // The dash starts a little before the path, so its round end does not show as a dot.
      const dash = length + 10;
      gsap.set(path, { strokeDasharray: dash, strokeDashoffset: dash + 4, fillOpacity: 0 });
      together(start, (part) => {
        part.to(path, { strokeDashoffset: 0, duration, ease: "power1.inOut" }, 0);
        part.to(path, { fillOpacity: 1, duration: duration / 2 }, duration / 2);
      });
    }
    return e;
  }

  /** Puts a cross on `route`, at the share `at` of the way, where it stays. Returns the cross. */
  function cut(route, { start, at = 0.5, id = `cut-${route}`, tone: name = "error" } = {}) {
    if (!way(route).length) throw new Error(`"${route}" is not drawn, so it cannot be cut.`);
    const e = wire(id);
    const cutLine = stage.querySelector(`[data-id="${CSS.escape(route)}"]`);
    if (cutLine) e.dataset.cuts = route;
    const disc = svgPart(e, "circle", { class: "gap", r: 11 });
    const mark = svgPart(e, "path", { class: "open" });
    colorLine(e, name);
    followers.push(() => {
      const p = trace(route, 24)[Math.round(24 * at)];
      if (!p) return;
      disc.setAttribute("cx", p.x);
      disc.setAttribute("cy", p.y);
      mark.setAttribute("d", cross(p));
    });
    appear(e, start);
    redraw();
    return e;
  }

  const fade =
    (autoAlpha) =>
    (targets, { start, duration = 0.35 } = {}) =>
      together(start, (part) => {
        part.to(list(targets).flatMap(nodes), { autoAlpha, duration }, 0);
      });

  /**
   * Colors elements; "plain" gives back their first color. An element that comes colored
   * into a step, and that the step turns plain and later colors again, keeps its color in between,
   * so it does not blink.
   */
  function tone(targets, name, { start, duration = 0.35 } = {}) {
    const to = name === "plain" ? undefined : paint(name);
    const all = list(targets).flatMap(nodes);
    settle();
    const part = gsap.timeline();
    if (current) {
      current.add(part, start);
      if (to) for (const e of all) keepColor(e, part.startTime());
      for (const e of all) {
        // Plain after a color of this same step is meant to be seen.
        e.cleared = to || e.colored === current ? undefined : { step: current, part };
        if (to) e.colored = current;
      }
      settle();
    }
    const set = (node, property, value) => {
      node.plain ??= {};
      node.plain[property] ??= getComputedStyle(node)[property];
      if (node.plain[property] === "none") return;
      part.to(node, { [property]: value ?? node.plain[property], duration }, 0);
    };
    for (const e of all) {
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
      for (const node of e.querySelectorAll(":scope > .body")) {
        if (e.matches(".member")) fillField(part, node, to?.fill, duration);
        else set(node, "fill", to?.fill);
      }
      for (const node of e.querySelectorAll(":scope > .head")) set(node, "fill", to?.line);
      for (const node of e.querySelectorAll(":scope > .t")) set(node, "fill", to?.ink);
    }
    if (!current) part.progress(1);
  }
  /** Drops the change to plain that `e` got earlier in this step, before `time`. */
  function keepColor(e, time) {
    const { step, part } = e.cleared ?? {};
    if (step !== current || part.startTime() > time) return;
    // Back to before the change, so the color it had is on the element again.
    current.time(part.startTime());
    part.time(0);
    part.killTweensOf([e, ...e.children]);
  }
  /**
   * Fills a record's field, which has no fill of its own. Its opacity fades, since a tween between
   * "no color" and a color passes through gray.
   */
  function fillField(part, node, fill, duration) {
    if (getComputedStyle(node).fill === "none") {
      if (!fill) return;
      gsap.set(node, { fill, fillOpacity: 0 });
    }
    if (!fill) part.to(node, { fillOpacity: 0, duration }, 0);
    else {
      const clear = Number(getComputedStyle(node).fillOpacity) === 0;
      if (clear) part.set(node, { fill }, 0);
      else part.to(node, { fill, duration }, 0);
      part.to(node, { fillOpacity: 1, duration }, 0);
    }
  }

  /** Changes the label of an element; the old one fades out before the new one fades in, so they never overlap. */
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
      const out = duration * 0.4;
      part.to(old, { autoAlpha: 0, duration: out }, 0);
      part.to(fresh, { autoAlpha: 1, duration: duration - out }, out);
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
  /** Dims everything but `targets`, which get a heavier outline; without targets, brings all back. */
  function focus(targets, { start, duration = 0.35 } = {}) {
    settle();
    const keep = new Set(targets === undefined ? [] : list(targets).flatMap(nodes));
    // An edge stays with its two ends, as in a diagram's steps.
    const lit = new Set([...keep].map((e) => e.dataset.id));
    for (const e of stage.querySelectorAll(".wire[data-id]")) {
      const ends = /^(.+?)->(.+?)(-\d+)?$/.exec(e.dataset.id);
      if (ends && lit.has(ends[1]) && lit.has(ends[2])) keep.add(e);
    }
    // A cross stays with the line it cuts.
    for (const e of stage.querySelectorAll("[data-cuts]"))
      if (nodes(e.dataset.cuts).some((line) => keep.has(line))) keep.add(e);
    const all = [...stage.querySelectorAll("[data-id], .item")];
    together(start, (part) => {
      for (const e of all) {
        const dim = targets !== undefined && !keep.has(e);
        outline(part, e, targets !== undefined && !dim, duration);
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

  /** Makes the outline of `e` heavier, as a step of a diagram does, or gives back its first weight. */
  function outline(part, e, heavy, duration) {
    const html = e instanceof HTMLElement;
    const property = html ? "borderWidth" : "strokeWidth";
    const parts = html
      ? [e].filter((x) => x.matches(".box, .token, .circle"))
      : e.querySelectorAll(":scope > :is(.body, .line, .open, .detail, .edge)");
    for (const node of parts) {
      if (!heavy && node.thin === undefined) continue;
      const style = getComputedStyle(node);
      node.thin ??= Number.parseFloat(html ? style.borderTopWidth : style.strokeWidth);
      const weight = node.thin + (heavy ? (html ? 1 : 0.75) : 0);
      // GSAP would round 1.5 pixels to 2.
      part.to(node, { [property]: weight, autoRound: false, duration }, 0);
    }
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
    followers = [];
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
    master = gsap.timeline({ paused: true, onUpdate: redraw });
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
        swap,
        connect,
        draw,
        circle,
        cut,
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
          redraw();
          now = 0;
          send({ type: "ready", steps: steps.map((s) => s.say), options });
          if (at && at <= steps.length) {
            now = at;
            master.time(steps[at - 1].end);
          }
          send({ type: "at", step: now });
        },
        (error) => {
          if (own !== run || error?.name === "AbortError") return;
          // Takes away the last run's steps, but keeps the options, which may lead out of the error.
          send({ type: "ready", steps: [], options });
          fail(error);
        },
      );
    };
    const names =
      "stage, width, height, el, center, along, color, gsap, step, option, add, icon, box, token, text, send, move, swap, connect, draw, circle, cut, show, hide, tone, set, pulse, shake, focus";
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
