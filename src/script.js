(() => {
"use strict";

/* ---------------------------------------------------------------
   0. Reduced motion / unit sizing
---------------------------------------------------------------- */
const mqReduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let REDUCED = mqReduced.matches;
mqReduced.addEventListener?.("change", (e) => { REDUCED = e.matches; });

let UNIT = 1; // current px value of 1 "u", kept in sync with CSS var(--u)
function setUnit() {
  const w = document.documentElement.clientWidth;
  UNIT = w <= 820 ? Math.min(w / 390, 1.5) : w / 1440;
  document.documentElement.style.setProperty("--u", UNIT + "px");
}
setUnit();
window.addEventListener("resize", setUnit);

function isMobile() { return window.matchMedia("(max-width:820px)").matches; }

/* ---------------------------------------------------------------
   1. Lenis smooth scroll (driven from our own rAF loop)
---------------------------------------------------------------- */
let lenis = null;
if (!REDUCED && window.Lenis) {
  lenis = new window.Lenis({ lerp: 0.067, wheelMultiplier: 1, smoothWheel: true, autoRaf: false });
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href").slice(1);
      e.preventDefault();
      if (!id) { lenis.scrollTo(0, { offset: -10 }); return; }
      const target = document.getElementById(id);
      if (target) lenis.scrollTo(target, { offset: -10 });
    });
  });
} else {
  // still make anchors work without smoothing
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href").slice(1);
      if (!id) { e.preventDefault(); window.scrollTo({ top: 0 }); return; }
      const target = document.getElementById(id);
      if (target) { e.preventDefault(); target.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" }); }
    });
  });
}

/* ---------------------------------------------------------------
   2. Generic looping-video pair mechanics (shared by hero + icon feed)
---------------------------------------------------------------- */
class LoopPair {
  constructor(videoA, videoB, { onRender } = {}) {
    this.a = videoA;
    this.b = videoB;
    this.E = 4.0;
    this.X = 0.2;
    this.rate = 1.04;
    this.active = videoA;
    this.idle = videoB;
    this.fading = false;
    this.w = 0;
    this.firstPass = true;
    this.onRender = onRender || (() => {});
    [videoA, videoB].forEach((v) => {
      v.addEventListener("loadedmetadata", () => { try { v.playbackRate = this.rate; } catch (e) {} });
    });
  }
  start() {
    try {
      this.a.currentTime = 0;
      this.b.currentTime = 0;
      this.a.playbackRate = this.rate;
      this.b.playbackRate = this.rate;
      this.active.play().catch(() => {});
    } catch (e) {}
    this.render();
  }
  tick() {
    const a = this.active, b = this.idle;
    if (!this.fading) {
      if (a.paused && !a.ended) { a.play().catch(() => {}); }
      if (a.currentTime >= this.E || a.ended) {
        try { b.currentTime = 0; } catch (e) {}
        b.play().catch(() => {});
        this.fading = true;
      }
    } else {
      this.w = Math.min(1, b.currentTime / this.X);
      if (b.currentTime >= this.X || a.ended) {
        try { a.pause(); a.currentTime = 0; } catch (e) {}
        const prevActive = this.active;
        this.active = this.idle;
        this.idle = prevActive;
        this.fading = false;
        this.w = 0;
        this.firstPass = false;
      }
    }
    this.render();
  }
  render() { this.onRender(this.active, this.idle, this.w); }
  seekPhase(p) {
    const ph = p % this.E;
    const passes = Math.floor(p / this.E);
    if (passes > 0 && ph < this.X) {
      try { this.a.currentTime = this.E + ph; this.b.currentTime = ph; } catch (e) {}
      this.w = ph / this.X;
      this.onRender(this.a, this.b, this.w);
    } else {
      try { this.a.currentTime = ph; } catch (e) {}
      this.w = 0;
      this.onRender(this.a, this.b, 0);
    }
  }
}

/* ---------------------------------------------------------------
   3. Hero video pair
---------------------------------------------------------------- */
const heroA = document.getElementById("heroVidA");
const heroB = document.getElementById("heroVidB");
const heroLoop = new LoopPair(heroA, heroB, {
  onRender(active, idle, w) {
    active.style.opacity = "1"; active.style.zIndex = "1";
    idle.style.opacity = String(w); idle.style.zIndex = "2";
  },
});

/* ---------------------------------------------------------------
   4. Icon feed pair + WebGL per-card renderer
---------------------------------------------------------------- */
const feedA = document.getElementById("iconFeedA");
const feedB = document.getElementById("iconFeedB");
const iconLoop = new LoopPair(feedA, feedB, { onRender() {} });

const VS_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main(){
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;
const FS_SRC = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform vec4 uCrop;
uniform float uW;
void main(){
  vec2 t = uCrop.xy + vUv * uCrop.zw;
  vec3 cA = texture2D(uTexA, t).rgb;
  vec3 cB = texture2D(uTexB, t).rgb;
  vec3 c = mix(cA, cB, uW);
  vec3 bg = vec3(0.059, 0.045, 0.118);
  float a = smoothstep(0.03, 0.15, distance(c, bg));
  vec3 f = clamp((c - bg * (1.0 - a)) / max(a, 0.0001), 0.0, 1.0);
  gl_FragColor = vec4(f * a, a);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn("shader compile error", gl.getShaderInfoLog(sh));
  }
  return sh;
}

class IconCanvas {
  constructor(canvas, cropX) {
    this.canvas = canvas;
    this.cropX = cropX;
    this.live = false;
    this.onscreen = false;
    this.gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!this.gl) return;
    const gl = this.gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS_SRC));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS_SRC));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    this.prog = prog;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.uCrop = gl.getUniformLocation(prog, "uCrop");
    this.uW = gl.getUniformLocation(prog, "uW");
    const uTexA = gl.getUniformLocation(prog, "uTexA");
    const uTexB = gl.getUniformLocation(prog, "uTexB");
    gl.uniform1i(uTexA, 0);
    gl.uniform1i(uTexB, 1);

    this.texA = gl.createTexture();
    this.texB = gl.createTexture();
    [this.texA, this.texB].forEach((tex) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    });

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // crop is constant per-card: x0/1920, 282/1080, 520/1920, 520/1080
    gl.uniform4f(this.uCrop, cropX / 1920, 282 / 1080, 520 / 1920, 520 / 1080);
  }
  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }
  }
  draw(activeVideo, idleVideo, w) {
    const gl = this.gl;
    if (!gl) return;
    if (activeVideo.readyState < 2) return;
    this.resize();
    gl.useProgram(this.prog);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texA);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, activeVideo); } catch (e) { return; }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texB);
    const bTex = w > 0 && idleVideo.readyState >= 2 ? idleVideo : activeVideo;
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bTex); } catch (e) {}

    gl.uniform1f(this.uW, w > 0 && bTex === idleVideo ? w : 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!this.live) {
      this.live = true;
      this.canvas.classList.add("live");
      this.canvas.style.backgroundImage = "none";
    }
  }
}

const ICON_SHEET_POSTER = "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261205_061158_b9af0310-4271-49f3-9dbf-bd3b6c4adfad.png&w=1600&q=85";
const POSTER_X = { 109: 7.79, 690: 49.29, 1280: 91.43 };

const iconCanvases = [];
document.querySelectorAll(".card").forEach((card) => {
  const canvas = card.querySelector(".icon-canvas");
  const cropX = parseFloat(card.dataset.cropx);
  const posX = POSTER_X[cropX] ?? 49.29;
  canvas.style.backgroundImage = `url('${ICON_SHEET_POSTER}')`;
  canvas.style.backgroundSize = "369.2% auto";
  canvas.style.backgroundPosition = `${posX}% 49.85%`;
  const ic = new IconCanvas(canvas, cropX);
  ic.card = card;
  iconCanvases.push(ic);
});

if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver(
    (entries) => { entries.forEach((e) => {
      const ic = iconCanvases.find((c) => c.canvas === e.target);
      if (ic) ic.onscreen = e.isIntersecting;
    }); },
    { rootMargin: "50px 0px 50px 0px", threshold: 0 }
  );
  iconCanvases.forEach((ic) => io.observe(ic.canvas));
} else {
  iconCanvases.forEach((ic) => { ic.onscreen = true; });
}

function drawIcons() {
  iconCanvases.forEach((ic) => {
    const hidden = ic.card.classList.contains("on") || ic.card.matches(":hover");
    // icon stays visible on hover per spec; "hidden" tracking kept for future use
    if (ic.onscreen) ic.draw(iconLoop.active, iconLoop.idle, iconLoop.w);
  });
}

/* ---------------------------------------------------------------
   5. Marquee (constant speed, independent of scroll)
---------------------------------------------------------------- */
const track = document.getElementById("marqueeTrack");
let marqueeSetWidth = 0;
let marqueeOffset = 0;
if (track) {
  const originals = Array.from(track.children);
  for (let i = 0; i < 3; i++) {
    originals.forEach((c) => {
      const clone = c.cloneNode(true);
      clone.setAttribute("aria-hidden", "true");
      track.appendChild(clone);
    });
  }
  function measureMarquee() {
    const style = getComputedStyle(track);
    const gap = parseFloat(style.columnGap || style.gap) || 0;
    let w = 0;
    originals.forEach((c) => { w += c.getBoundingClientRect().width; });
    w += gap * originals.length; // gaps between the N originals + the seam gap to the next clone
    marqueeSetWidth = w;
  }
  measureMarquee();
  window.addEventListener("resize", measureMarquee);
  if (REDUCED) {
    track.style.transform = "translate3d(0,0,0)";
  }
}

/* ---------------------------------------------------------------
   6. Crazy mode toggle (visual only, changes nothing else)
---------------------------------------------------------------- */
const crazyOn = document.getElementById("crazyOn");
const crazyOff = document.getElementById("crazyOff");
function setCrazy(onPressed) {
  crazyOn.setAttribute("aria-pressed", onPressed ? "true" : "false");
  crazyOff.setAttribute("aria-pressed", onPressed ? "false" : "true");
}
crazyOn?.addEventListener("click", () => setCrazy(true));
crazyOff?.addEventListener("click", () => setCrazy(false));

/* ---------------------------------------------------------------
   7. Card hover / touch / keyboard interaction
---------------------------------------------------------------- */
const canHover = window.matchMedia("(hover: hover)").matches;
document.querySelectorAll(".card").forEach((card) => {
  if (!canHover) {
    card.addEventListener("click", (e) => {
      if (card.classList.contains("on")) return; // let the tap-through follow links/etc when already open
      e.preventDefault();
      document.querySelectorAll(".card.on").forEach((c) => { if (c !== card) c.classList.remove("on"); });
      card.classList.add("on");
    });
  }
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      card.classList.toggle("on");
    }
  });
});

/* ---------------------------------------------------------------
   8. Entrance animations (title slide / fades / card rise)
---------------------------------------------------------------- */
const TITLE_STEPS = [13, 63, 69, 66, 57, 47, 40, 32, 26, 22, 17, 13, 10, 7, 5, 3, 1];
const CARD_STEPS = [87, 71, 61, 51, 42, 34, 28, 21, 17, 13, 9, 6, 5, 2, 1];

function cumulativeValues(steps, start) {
  const sign = start < 0 ? 1 : -1;
  let acc = 0;
  const vals = [start];
  steps.forEach((s) => { acc += s; vals.push(start + sign * acc); });
  return vals;
}

function animateAxis(el, steps, start, axis, duration, delay) {
  if (REDUCED) { el.style.transform = ""; return; }
  const vals = cumulativeValues(steps, start);
  const n = vals.length - 1;
  const kfs = vals.map((v, i) => ({ transform: `translate${axis}(calc(${v} * var(--u)))`, offset: i / n }));
  el.animate(kfs, { duration, delay, easing: "linear", fill: "backwards" });
}

function fadeIn(el, duration, delay) {
  if (!el) return;
  if (REDUCED) { el.style.opacity = "1"; return; }
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration, delay, easing: "linear", fill: "both" });
}

function slideTitle(h2, delay) {
  h2.classList.add("in");
  animateAxis(h2, TITLE_STEPS, -491, "X", 530, delay);
}

function riseCard(card, delay) {
  card.classList.add("in");
  const start = isMobile() ? 537.6 : 448;
  animateAxis(card, CARD_STEPS, start, "Y", 550, delay);
}

function runTitleSequence(panel, delay) {
  const h2 = panel.querySelector("h2");
  const copy = panel.querySelector(".copy");
  const cta = panel.querySelector(".cta");
  slideTitle(h2, delay);
  fadeIn(copy, 650, delay + 330);
  fadeIn(cta, 650, delay + 450);
}

const partnersPanel = document.getElementById("partners");
const servicesPanel = document.getElementById("services");
const serviceCards = Array.from(document.querySelectorAll("#services .card"));

const entrance = { partners: false, services: false, mobileCards: [false, false, false] };

function fireServicesDesktop() {
  riseCard(serviceCards[0], 0);
  runTitleSequence(servicesPanel, 270);
  riseCard(serviceCards[1], 333);
  riseCard(serviceCards[2], 667);
}

function checkTriggers() {
  const vh = window.innerHeight;
  const mobile = isMobile();
  const thresh = mobile ? vh * 0.6 : vh * 0.25;

  if (!entrance.partners) {
    const r = partnersPanel.getBoundingClientRect();
    if (r.top < thresh) { runTitleSequence(partnersPanel, 0); entrance.partners = true; }
  }
  if (!entrance.services) {
    const r = servicesPanel.getBoundingClientRect();
    if (r.top < thresh) {
      entrance.services = true;
      if (mobile) { runTitleSequence(servicesPanel, 0); } else { fireServicesDesktop(); }
    }
  }
  if (mobile) {
    serviceCards.forEach((card, i) => {
      if (entrance.mobileCards[i]) return;
      const r = card.getBoundingClientRect();
      if (r.top < vh * 0.92) { riseCard(card, 0); entrance.mobileCards[i] = true; }
    });
  }
}

if (REDUCED) {
  document.documentElement.classList.remove("anim");
}

/* ---------------------------------------------------------------
   9. Deterministic recording hook
---------------------------------------------------------------- */
window.__loops = {
  hero: heroLoop,
  icons: iconLoop,
  draw: drawIcons,
};

/* ---------------------------------------------------------------
   10. Main loop
---------------------------------------------------------------- */
let lastT = performance.now();

function frame(now) {
  if (!window.__REC) {
    if (lenis) lenis.raf(now);

    if (!REDUCED) {
      heroLoop.tick();
      iconLoop.tick();
      drawIcons();

      if (track && marqueeSetWidth > 0) {
        const dt = Math.min(now - lastT, 100) / 1000;
        marqueeOffset -= 90 * UNIT * dt;
        if (Math.abs(marqueeOffset) >= marqueeSetWidth) marqueeOffset += marqueeSetWidth;
        track.style.transform = `translate3d(${marqueeOffset}px,0,0)`;
      }
      checkTriggers();
    }
  }
  lastT = now;
  requestAnimationFrame(frame);
}

function boot() {
  if (!REDUCED) {
    heroLoop.start();
    iconLoop.start();
  } else {
    heroLoop.seekPhase(0);
    iconLoop.seekPhase(0);
    drawIcons();
    window.addEventListener("scroll", drawIcons, { passive: true });
    // everything already visible per the reduced-motion CSS override
  }
  lastT = performance.now();
  requestAnimationFrame(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

})();
