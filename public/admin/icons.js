// What this file does: Provides the single-source createElementNS SVG icon factory and animated 0-100 radial SVG health meter for GrabLab CMS Admin.
// What happens if deleted: GrabLab's /admin/messages Site Health Scorecard cannot render its radial 0-100 SVG meter or status icons.

export const SVG_NS = "http://www.w3.org/2000/svg";
export const HEALTH_RING_RADIUS = 52;
export const HEALTH_RING_CIRCUMFERENCE = 2 * Math.PI * HEALTH_RING_RADIUS;

const ICON_PATHS = Object.freeze({
  pulse: "M3 12h4l3-7 4 14 3-7h4",
  shield: "M12 2l8 4v6c0 5.25-3.4 9.74-8 11-4.6-1.26-8-5.75-8-11V6l8-4z",
  warn: "M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  check: "M20 6L9 17l-5-5",
  restore: "M9 14L4 9l5-5m-5 5h11a5 5 0 1 1 0 10h-3",
  memory: "M12 3a7 7 0 0 0-7 7c0 2.7 1.5 5 3.7 6.2L9 19h6l.3-2.8C17.5 15 19 12.7 19 10a7 7 0 0 0-7-7zm-3 18h6",
  pin: "M12 17v5m-5-9l1.5-6h7L17 13H7z",
});

/**
 * Create a currentColor SVG icon using document.createElementNS (zero raw SVG HTML strings).
 * @param {string} name
 * @param {{ doc?: Document, className?: string, label?: string }} [options]
 * @returns {SVGSVGElement}
 */
export function createCmsIcon(name, options = {}) {
  const doc = options.doc || globalThis.document;
  if (!doc || typeof doc.createElementNS !== "function") {
    throw new Error("A document implementing createElementNS is required.");
  }
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", options.className ? `cms-svg-icon ${options.className}` : "cms-svg-icon");
  if (options.label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", String(options.label));
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICON_PATHS[name] || ICON_PATHS.pulse);
  svg.appendChild(path);
  return svg;
}

function clampScore(raw) {
  const n = Number.parseInt(String(raw ?? "0"), 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n > 100) return 100;
  return n;
}

/**
 * Create an accessible radial 0-100 SVG health meter driven strictly via setAttribute (zero inline style="").
 * @param {{ doc?: Document, score?: number | string, label?: string, id?: string }} [options]
 * @returns {SVGSVGElement}
 */
export function createHealthRing(options = {}) {
  const doc = options.doc || globalThis.document;
  if (!doc || typeof doc.createElementNS !== "function") {
    throw new Error("A document implementing createElementNS is required.");
  }
  const pct = clampScore(options.score);
  const circ = HEALTH_RING_CIRCUMFERENCE.toFixed(2);
  const offset = (HEALTH_RING_CIRCUMFERENCE * (1 - pct / 100)).toFixed(2);

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("width", "124");
  svg.setAttribute("height", "124");
  svg.setAttribute("class", "cms-health-ring");
  svg.setAttribute("role", "progressbar");
  svg.setAttribute("aria-valuemin", "0");
  svg.setAttribute("aria-valuemax", "100");
  svg.setAttribute("aria-valuenow", String(pct));
  svg.setAttribute("aria-label", options.label || "Site Health Scorecard (0-100)");
  if (options.id) {
    svg.setAttribute("id", String(options.id));
  }

  const track = doc.createElementNS(SVG_NS, "circle");
  track.setAttribute("class", "cms-health-ring-track");
  track.setAttribute("cx", "60");
  track.setAttribute("cy", "60");
  track.setAttribute("r", String(HEALTH_RING_RADIUS));
  track.setAttribute("fill", "none");
  track.setAttribute("stroke-width", "10");
  svg.appendChild(track);

  const fill = doc.createElementNS(SVG_NS, "circle");
  fill.setAttribute("class", "cms-health-ring-fill");
  fill.setAttribute("cx", "60");
  fill.setAttribute("cy", "60");
  fill.setAttribute("r", String(HEALTH_RING_RADIUS));
  fill.setAttribute("fill", "none");
  fill.setAttribute("stroke-width", "10");
  fill.setAttribute("stroke-linecap", "round");
  fill.setAttribute("stroke-dasharray", circ);
  fill.setAttribute("stroke-dashoffset", offset);
  fill.setAttribute("transform", "rotate(-90 60 60)");
  svg.appendChild(fill);

  const textEl = doc.createElementNS(SVG_NS, "text");
  textEl.setAttribute("class", "cms-health-ring-text");
  textEl.setAttribute("x", "60");
  textEl.setAttribute("y", "65");
  textEl.setAttribute("text-anchor", "middle");
  textEl.textContent = `${pct}`;
  svg.appendChild(textEl);

  return svg;
}

/**
 * Update an existing createHealthRing SVG strictly via setAttribute and textContent.
 * @param {SVGSVGElement} svg
 * @param {number | string} score
 */
export function updateHealthRing(svg, score) {
  if (!svg) return 0;
  const pct = clampScore(score);
  const offset = (HEALTH_RING_CIRCUMFERENCE * (1 - pct / 100)).toFixed(2);
  svg.setAttribute("aria-valuenow", String(pct));
  const fill = svg.querySelector ? svg.querySelector(".cms-health-ring-fill") : null;
  if (fill) {
    fill.setAttribute("stroke-dashoffset", offset);
  } else {
    for (const ch of svg.children || []) {
      if ((ch.getAttribute && ch.getAttribute("class")) === "cms-health-ring-fill") {
        ch.setAttribute("stroke-dashoffset", offset);
      }
    }
  }
  const textEl = svg.querySelector ? svg.querySelector(".cms-health-ring-text") : null;
  if (textEl) {
    textEl.textContent = `${pct}`;
  } else {
    for (const ch of svg.children || []) {
      if ((ch.getAttribute && ch.getAttribute("class")) === "cms-health-ring-text") {
        ch.textContent = `${pct}`;
      }
    }
  }
  return pct;
}
