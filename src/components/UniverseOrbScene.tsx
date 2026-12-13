"use client";

// Vanilla three.js scene for UniverseOrb. This module is the ONLY place
// `three` is imported, and UniverseOrb loads it via next/dynamic
// (ssr: false) only after visibility + idle gates pass and only when the
// user has not asked for reduced motion / save-data. Never import this
// file statically from a page or panel — that would pull three into the
// initial bundle.
//
// One point = one catalogued symbol, coloured by category (never by
// performance). Motion encodes nothing: slow rotation + a subtle pulse
// are decoration only. The canvas is aria-hidden; all meaning lives in
// the DOM legend rendered by UniverseOrb.
import { useEffect, useRef } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import { orbPointPositions, type OrbEntry } from "./UniverseOrb";

export type UniverseOrbSceneProps = {
  entries: OrbEntry[];
  /** Category id to emphasise, or null for all equal. */
  highlighted: string | null;
  paused: boolean;
  theme: "dark" | "light";
  /** available / total in [0, 1], or null when unknown (no arc drawn). */
  coverage: number | null;
  /** Called after the first frame is drawn, so the SVG fallback can hide. */
  onReady: () => void;
  /** Called on WebGL failure / context loss; parent swaps to the fallback. */
  onFail: () => void;
};

const FRAME_MS = 1000 / 30; // ambient rotation does not need 60fps

function roundSprite(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.55, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new CanvasTexture(c);
}

export default function UniverseOrbScene({
  entries,
  highlighted,
  paused,
  theme,
  coverage,
  onReady,
  onFail,
}: UniverseOrbSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  // Live-updated refs so highlight/pause never rebuild the scene.
  const highlightedRef = useRef(highlighted);
  highlightedRef.current = highlighted;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const callbacksRef = useRef({ onReady, onFail });
  callbacksRef.current = { onReady, onFail };

  // Rebuild only when the data/theme/coverage actually change (counts are
  // stable between polls, so this is effectively create-once).
  const entriesKey = entries.map((e) => `${e.id}:${e.count}`).join(",");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { onReady: ready, onFail: fail } = callbacksRef.current;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
    } catch {
      fail(); // no WebGL — parent keeps the static SVG fallback
      return;
    }

    const disposables: { dispose: () => void }[] = [];
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.touchAction = "pan-y"; // page scroll must win on touch
    canvas.style.display = "block";
    host.appendChild(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      fail();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    const scene = new Scene();
    const camera = new PerspectiveCamera(42, 1, 0.1, 20);
    camera.position.z = 3.25;
    const orb = new Group();
    orb.rotation.x = 0.35;
    scene.add(orb);

    // Drag to rotate (mouse/pen; touch keeps pan-y page scroll). Rotation
    // encodes nothing — it is inspection, not data.
    let dragX = 0.4;
    let dragY = 0.35;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onPointerDown = (e: PointerEvent) => {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      dragX += (e.clientX - lastX) * 0.008;
      dragY = Math.max(-1.1, Math.min(1.1, dragY + (e.clientY - lastY) * 0.006));
      lastX = e.clientX; lastY = e.clientY;
      orb.rotation.y = dragX;
      orb.rotation.x = dragY;
      renderer.render(scene, camera);
    };
    const onPointerUp = () => { dragging = false; };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.style.cursor = "grab";

    // Points: one Points cloud per category so the legend can dim the rest.
    const { positions, ranges } = orbPointPositions(entries);
    const sprite = roundSprite();
    disposables.push(sprite);
    const materials: { id: string; material: PointsMaterial }[] = [];
    for (const range of ranges) {
      if (range.count === 0) continue;
      const entry = entries[range.index];
      const geometry = new BufferGeometry();
      geometry.setAttribute(
        "position",
        new BufferAttribute(
          positions.subarray(range.start * 3, (range.start + range.count) * 3),
          3,
        ),
      );
      const material = new PointsMaterial({
        color: theme === "dark" ? entry.colorDark : entry.colorLight,
        size: 0.038,
        map: sprite,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        sizeAttenuation: true,
      });
      disposables.push(geometry, material);
      materials.push({ id: entry.id, material });
      orb.add(new Points(geometry, material));
    }

    // Faint shell so the sphere reads as a globe, not a dust cloud.
    const shellGeometry = new SphereGeometry(0.985, 28, 18);
    const shellMaterial = new MeshBasicMaterial({
      color: theme === "dark" ? 0x94a3b8 : 0x64748b,
      wireframe: true,
      transparent: true,
      opacity: theme === "dark" ? 0.055 : 0.09,
      depthWrite: false,
    });
    disposables.push(shellGeometry, shellMaterial);
    orb.add(new Mesh(shellGeometry, shellMaterial));

    // Coverage ring: arc = priced in latest scan / catalogued. This is the
    // honesty ring — it never implies the whole catalogue is live-priced.
    if (coverage !== null) {
      const trackGeometry = new RingGeometry(1.14, 1.165, 96);
      const trackMaterial = new MeshBasicMaterial({
        color: theme === "dark" ? 0x94a3b8 : 0x64748b,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: DoubleSide,
      });
      disposables.push(trackGeometry, trackMaterial);
      const track = new Mesh(trackGeometry, trackMaterial);
      track.rotation.x = Math.PI / 2.6;
      scene.add(track);

      if (coverage > 0) {
        const arcGeometry = new RingGeometry(
          1.14,
          1.165,
          96,
          1,
          Math.PI / 2 - coverage * Math.PI * 2,
          coverage * Math.PI * 2,
        );
        const arcMaterial = new MeshBasicMaterial({
          color: theme === "dark" ? 0x2dd4bf : 0x0f766e,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          side: DoubleSide,
        });
        disposables.push(arcGeometry, arcMaterial);
        const arc = new Mesh(arcGeometry, arcMaterial);
        arc.rotation.x = Math.PI / 2.6;
        scene.add(arc);
      }
    }

    // --- sizing -----------------------------------------------------------
    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === 0 || h === 0) return;
      const dprCap = w < 768 ? 1.25 : 1.5;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      renderer.setSize(w, h, false);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(host);

    // --- animation loop: runs only while visible, tab shown, unpaused ----
    let raf = 0;
    let running = false;
    let onScreen = true;
    let lastDraw = 0;
    let announcedReady = false;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - lastDraw < FRAME_MS) return; // ~30fps cap
      lastDraw = now;
      // No idle rotation or pulse: motion that encodes nothing is slop.
      // The loop only redraws for category highlight changes.
      orb.rotation.y = dragX;
      orb.rotation.x = dragY;
      orb.scale.setScalar(1);
      const active = highlightedRef.current;
      for (const { id, material } of materials) {
        const dimmed = active !== null && active !== id;
        material.opacity = dimmed ? 0.1 : 0.92;
        material.size = active === id ? 0.052 : 0.038;
      }
      renderer.render(scene, camera);
      if (!announcedReady) {
        announcedReady = true;
        ready();
      }
    };

    const syncLoop = () => {
      const shouldRun =
        onScreen && !document.hidden && !pausedRef.current;
      if (shouldRun && !running) {
        running = true;
        lastDraw = 0;
        raf = requestAnimationFrame(draw);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf); // pause = cancel RAF, not skip-draw
        // One final static frame so pause/highlight changes still show.
        renderer.render(scene, camera);
      }
    };

    const intersectionObserver =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (observed) => {
              onScreen = observed.some((o) => o.isIntersecting);
              syncLoop();
            },
            { threshold: 0.05 },
          )
        : null;
    intersectionObserver?.observe(host);

    const onVisibility = () => syncLoop();
    document.addEventListener("visibilitychange", onVisibility);
    // Pause button toggles arrive via prop; poll the ref cheaply through a
    // lightweight interval only while mounted (250ms, no rendering).
    // Watch pause/highlight props: sync the loop, and if paused, redraw a
    // single static frame so a legend highlight still shows while paused.
    let lastPaused = pausedRef.current;
    let lastHighlighted = highlightedRef.current;
    const pauseWatcher = window.setInterval(() => {
      const changed =
        pausedRef.current !== lastPaused ||
        highlightedRef.current !== lastHighlighted;
      lastPaused = pausedRef.current;
      lastHighlighted = highlightedRef.current;
      syncLoop();
      if (changed && !running) {
        const active = highlightedRef.current;
        for (const { id, material } of materials) {
          material.opacity = active !== null && active !== id ? 0.1 : 0.92;
          material.size = active === id ? 0.052 : 0.038;
        }
        renderer.render(scene, camera);
      }
    }, 250);

    // First frame immediately (even if the loop then pauses), then run.
    renderer.render(scene, camera);
    announcedReady = true;
    ready();
    syncLoop();

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(pauseWatcher);
      document.removeEventListener("visibilitychange", onVisibility);
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
    // entriesKey captures entries; theme/coverage rebuild intentionally.
    // coverage is read once at build: a priced-count change between polls
  // must not tear down the WebGL context. The caption carries the exact
  // current numbers.
  }, [entriesKey, theme]);

  return <div ref={hostRef} className="absolute inset-0" aria-hidden="true" />;
}
