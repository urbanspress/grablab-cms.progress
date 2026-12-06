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
  form: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 6h6m-6 4h4",
  inbox: "M4 4h16v12l-3 4H7l-3-4V4zm0 10h5l2 2h2l2-2h5",
  webhook: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5l5 5 5-5m-5 5V3",
  plus: "M12 5v14m-7-7h14",
  trash: "M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
  arrowUp: "M12 19V5m-7 7l7-7 7 7",
  arrowDown: "M12 5v14m7-7l-7 7-7-7",
  replay: "M1 4v6h6M3.51 15a9 9 0 1 0 2.13-9.36L1 10",
  close: "M18 6L6 18M6 6l12 12",
  sliders: "M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6",
  clock: "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 5v5l3 3",
  calendar: "M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM16 2v4M8 2v4M3 10h18",
  comment: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  gitDiff: "M18 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm7 1h3a2 2 0 0 1 2 2v3m-7 5H8a2 2 0 0 1-2-2v-3",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z",
  folder: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z",
  image: "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm12.5 5l-5-5L5 21",
  crosshair: "M12 2v4m0 12v4M2 12h4m12 0h4M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m12-6l-5-5-5 5m5-5v12",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zm11-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  menu: "M3 6h18M3 12h18M3 18h18",
  shuffle: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5",
  arrowLeft: "M19 12H5m7-7l-7 7 7 7",
  arrowRight: "M5 12h14m-7-7l7 7-7 7",
  globe: "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm-9.8 10h19.6M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
  layers: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  alertCircle: "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 6v4m0 4h.01",
  monitor: "M2 4h20v12H2zM8 20h8M12 16v4",
  smartphone: "M7 2h10v20H7zM11 18h2",
  code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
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
