/**
 * A procedural 3D mannequin (three.js): a jointed figure of capsules and
 * spheres, moved by keyframed joint angles per movement (motions.ts) and
 * timed by the exercise's tempo. Drag to turn it, front and side views,
 * slow motion, and the working muscles in peach. It renders only while on
 * screen and the tab is visible (no wasted frames).
 *
 * A licensed exercise-animation pack replaces these clips later (PLAN.md).
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { type Marker, type Motion, motionFor, type Pose, phases, poseAt } from "./motions";

const D = Math.PI / 180;

interface Rig {
  root: THREE.Group;
  spine: THREE.Group;
  neck: THREE.Group;
  sh: [THREE.Group, THREE.Group];
  el: [THREE.Group, THREE.Group];
  hip: [THREE.Group, THREE.Group];
  knee: [THREE.Group, THREE.Group];
  ankle: [THREE.Group, THREE.Group];
  hand: [THREE.Group, THREE.Group];
  markers: Record<Marker, THREE.Object3D[]>;
  muscles: Map<string, THREE.Mesh[]>;
  barBack: THREE.Object3D;
}

function cssColor(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** A capsule hanging down from its joint. */
function limb(len: number, r: number, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 6, 14);
  g.translate(0, -len / 2, 0);
  return new THREE.Mesh(g, mat);
}

function ball(r: number, mat: THREE.Material, s: [number, number, number] = [1, 1, 1]) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat);
  m.scale.set(...s);
  return m;
}

function marker(parent: THREE.Object3D, x: number, y: number, z: number) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

function buildRig(body: THREE.Material, joint: THREE.Material, muscle: THREE.Material): Rig {
  const muscles = new Map<string, THREE.Mesh[]>();
  const patch = (
    name: string,
    parent: THREE.Object3D,
    p: [number, number, number],
    s: [number, number, number],
  ) => {
    const m = ball(1, muscle, s);
    m.position.set(...p);
    m.visible = false;
    parent.add(m);
    muscles.set(name, [...(muscles.get(name) ?? []), m]);
  };

  const root = new THREE.Group();
  root.add(ball(1, body, [0.15, 0.1, 0.11]));
  const spine = new THREE.Group();
  spine.position.set(0, 0.05, 0);
  root.add(spine);
  const abdomen = limb(0.26, 0.11, body);
  abdomen.rotation.x = Math.PI;
  abdomen.scale.set(1.15, 1, 0.85);
  spine.add(abdomen);
  const chest = limb(0.3, 0.14, body);
  chest.rotation.x = Math.PI;
  chest.position.y = 0.17;
  chest.scale.set(1.25, 1, 0.78);
  spine.add(chest);
  const neck = new THREE.Group();
  neck.position.set(0, 0.48, 0);
  spine.add(neck);
  const neckMesh = limb(0.1, 0.04, joint);
  neckMesh.rotation.x = Math.PI;
  neck.add(neckMesh);
  const head = ball(0.105, body, [0.92, 1.08, 1]);
  head.position.set(0, 0.15, 0.01);
  neck.add(head);
  const nose = ball(0.02, joint);
  nose.position.set(0, 0.15, 0.1);
  neck.add(nose);
  const barBack = marker(spine, 0, 0.43, -0.13);

  // torso muscles (in the spine's frame)
  for (const sx of [1, -1]) {
    patch("chest", spine, [0.07 * sx, 0.36, 0.1], [0.075, 0.06, 0.035]);
    patch("obliques", spine, [0.11 * sx, 0.12, 0.035], [0.03, 0.08, 0.055]);
    patch("lats", spine, [0.11 * sx, 0.26, -0.07], [0.045, 0.1, 0.045]);
    patch("glutes", root, [0.065 * sx, -0.04, -0.08], [0.07, 0.07, 0.045]);
    patch("hip-flexors", root, [0.08 * sx, -0.01, 0.075], [0.035, 0.05, 0.03]);
  }
  patch("abs", spine, [0, 0.13, 0.095], [0.065, 0.11, 0.03]);
  patch("upper-back", spine, [0, 0.33, -0.1], [0.1, 0.07, 0.035]);
  patch("traps", spine, [0, 0.45, -0.05], [0.1, 0.04, 0.045]);
  patch("lower-back", spine, [0, 0.1, -0.09], [0.06, 0.08, 0.03]);

  const sh: THREE.Group[] = [];
  const el: THREE.Group[] = [];
  const hand: THREE.Group[] = [];
  const hip: THREE.Group[] = [];
  const knee: THREE.Group[] = [];
  const ankle: THREE.Group[] = [];
  const markers: Record<Marker, THREE.Object3D[]> = {
    hands: [],
    toes: [],
    heels: [],
    knees: [],
    back: [marker(spine, 0, 0.36, -0.14)],
    pelvis: [marker(root, 0, -0.08, -0.1)],
  };
  for (const sx of [1, -1]) {
    // arm
    const s = new THREE.Group();
    s.rotation.order = "XZY";
    s.position.set(0.19 * sx, 0.43, 0);
    spine.add(s);
    s.add(ball(0.055, joint));
    s.add(limb(0.29, 0.046, body));
    patch("front-delts", s, [0, -0.03, 0.04], [0.045, 0.06, 0.03]);
    patch("side-delts", s, [0.045 * sx, -0.03, 0], [0.03, 0.06, 0.045]);
    patch("rear-delts", s, [0, -0.03, -0.04], [0.045, 0.06, 0.03]);
    patch("biceps", s, [0, -0.16, 0.035], [0.035, 0.085, 0.025]);
    patch("triceps", s, [0, -0.15, -0.035], [0.035, 0.09, 0.025]);
    const e = new THREE.Group();
    e.position.set(0, -0.29, 0);
    s.add(e);
    e.add(ball(0.042, joint));
    e.add(limb(0.26, 0.038, body));
    patch("forearms", e, [0, -0.09, 0.015], [0.034, 0.085, 0.03]);
    const h = new THREE.Group();
    h.position.set(0, -0.27, 0);
    e.add(h);
    h.add(ball(0.045, body, [0.8, 1.2, 0.6]));
    markers.hands.push(marker(h, 0, -0.02, 0));
    sh.push(s);
    el.push(e);
    hand.push(h);

    // leg
    const hp = new THREE.Group();
    hp.rotation.order = "XZY";
    hp.position.set(0.09 * sx, -0.05, 0);
    root.add(hp);
    hp.add(ball(0.07, joint));
    hp.add(limb(0.44, 0.068, body));
    patch("quads", hp, [0, -0.2, 0.05], [0.055, 0.15, 0.035]);
    patch("hamstrings", hp, [0, -0.21, -0.05], [0.05, 0.14, 0.035]);
    patch("adductors", hp, [-0.045 * sx, -0.15, 0], [0.025, 0.11, 0.04]);
    const k = new THREE.Group();
    k.position.set(0, -0.44, 0);
    hp.add(k);
    k.add(ball(0.055, joint));
    k.add(limb(0.42, 0.05, body));
    patch("calves", k, [0, -0.12, -0.04], [0.04, 0.1, 0.03]);
    markers.knees.push(marker(k, 0, 0, 0.05));
    const a = new THREE.Group();
    a.position.set(0, -0.42, 0);
    k.add(a);
    a.add(ball(0.04, joint));
    const foot = new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.06, 0.25, 3, 0.025), body);
    foot.position.set(0, -0.05, 0.07);
    a.add(foot);
    markers.heels.push(marker(a, 0, -0.08, -0.05));
    markers.toes.push(marker(a, 0, -0.08, 0.19));
    hip.push(hp);
    knee.push(k);
    ankle.push(a);
  }
  return {
    root,
    spine,
    neck,
    sh: sh as [THREE.Group, THREE.Group],
    el: el as [THREE.Group, THREE.Group],
    hip: hip as [THREE.Group, THREE.Group],
    knee: knee as [THREE.Group, THREE.Group],
    ankle: ankle as [THREE.Group, THREE.Group],
    hand: hand as [THREE.Group, THREE.Group],
    markers,
    muscles,
    barBack,
  };
}

const tmp = new THREE.Vector3();
function points(r: Rig, m: Marker): THREE.Vector3[] {
  return r.markers[m].map((o) => o.getWorldPosition(new THREE.Vector3()));
}
const minY = (ps: THREE.Vector3[]) => Math.min(...ps.map((p) => p.y));
const mid = (ps: THREE.Vector3[]) =>
  ps.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, ps.length));

function applyPose(r: Rig, p: Pose, m: Motion, pitch: number) {
  const g = (k: keyof Pose) => (p[k] ?? 0) * D;
  r.root.rotation.x = pitch;
  r.spine.rotation.x = g("spine");
  r.neck.rotation.x = g("neck");
  const side = [
    { s: "L" as const, sx: 1 },
    { s: "R" as const, sx: -1 },
  ];
  side.forEach(({ s, sx }, i) => {
    r.sh[i]!.rotation.set(-g(`sh${s}`), sx * g(`tw${s}`), sx * g(`shAb${s}`));
    r.el[i]!.rotation.x = -g(`el${s}`);
    r.hip[i]!.rotation.set(-g(`hip${s}`), 0, sx * g(`hipAb${s}`));
    r.knee[i]!.rotation.x = g(`knee${s}`);
    const extra = g(`ankle${s}`);
    r.ankle[i]!.rotation.x = m.flatFeet ? -(pitch - g(`hip${s}`) + g(`knee${s}`)) + extra : extra;
  });
}

/** Poses the figure for a moment and puts it on the floor, the bar or the bench. */
function place(r: Rig, m: Motion, p: Pose) {
  const a = m.anchor;
  r.root.position.set(0, 0.95, 0);
  if (a.kind === "solve") {
    const f = (deg: number) => {
      applyPose(r, p, m, deg * D);
      r.root.updateMatrixWorld(true);
      return minY(points(r, a.a)) - minY(points(r, a.b));
    };
    let lo = a.from;
    let hi = a.to;
    let flo = f(lo);
    const fhi = f(hi);
    if (Math.sign(flo) === Math.sign(fhi)) {
      f(Math.abs(flo) < Math.abs(fhi) ? lo : hi);
    } else {
      for (let i = 0; i < 22; i++) {
        const c = (lo + hi) / 2;
        const fc = f(c);
        if (Math.sign(fc) === Math.sign(flo)) {
          lo = c;
          flo = fc;
        } else hi = c;
      }
      f((lo + hi) / 2);
    }
    r.root.updateMatrixWorld(true);
    const pa = points(r, a.a);
    const all = [...pa, ...points(r, a.b)];
    const c = mid(pa);
    r.root.position.x -= c.x;
    r.root.position.z -= c.z;
    r.root.position.y -= minY(all);
    r.root.updateMatrixWorld(true);
    return;
  }
  applyPose(r, p, m, (p.pitch ?? 0) * D);
  r.root.updateMatrixWorld(true);
  if (a.kind === "feet") {
    const ps = [...points(r, "heels"), ...points(r, "toes")];
    const c = mid(ps);
    r.root.position.x -= c.x;
    r.root.position.z -= c.z;
    r.root.position.y -= minY(ps);
  } else if (a.kind === "hands") {
    const c = mid(points(r, "hands"));
    r.root.position.add(tmp.set(-c.x, a.y - c.y, -c.z));
  } else {
    r.root.position.set(0, a.y, 0);
  }
  r.root.updateMatrixWorld(true);
}

function barbell(mat: THREE.Material, plate: THREE.Material, len = 1.5) {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 12), mat);
  bar.rotation.z = Math.PI / 2;
  g.add(bar);
  for (const sx of [1, -1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 32), plate);
    p.rotation.z = Math.PI / 2;
    p.position.x = sx * (len / 2 - 0.12);
    g.add(p);
  }
  return g;
}

function dumbbell(mat: THREE.Material, plate: THREE.Material) {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.26, 10), mat);
  bar.rotation.z = Math.PI / 2;
  g.add(bar);
  for (const sx of [1, -1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 6), plate);
    p.rotation.z = Math.PI / 2;
    p.position.x = sx * 0.1;
    g.add(p);
  }
  return g;
}

export type View = "front" | "side" | "angle";

export function Mannequin(props: {
  animation: string | null;
  pattern: string;
  equipment: string[];
  muscles: string[];
  tempo: string | null;
  height?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [slow, setSlow] = useState(false);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const slowRef = useRef(false);
  const pausedRef = useRef(false);
  slowRef.current = slow;
  pausedRef.current = paused;
  const api = useRef<{
    view: (v: View) => void;
    slow: (s: boolean) => void;
    pause: (p: boolean) => void;
  }>(null);
  const { animation, pattern, tempo } = props;
  const equipmentKey = props.equipment.join(",");
  const musclesKey = props.muscles.join(",");

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    const equipment = equipmentKey ? equipmentKey.split(",") : [];
    const muscles = musclesKey ? musclesKey.split(",") : [];
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 50);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 8;
    controls.rotateSpeed = 0.8;

    const themed = document.documentElement.dataset.theme;
    const dark = themed ? themed === "dark" : !matchMedia("(prefers-color-scheme: light)").matches;
    const bodyColor = dark ? "#c9ccd3" : "#8a8f99";
    const body = new THREE.MeshStandardMaterial({
      color: bodyColor,
      roughness: 0.6,
      metalness: 0.05,
    });
    const joint = new THREE.MeshStandardMaterial({
      color: dark ? "#a9adb6" : "#6e737d",
      roughness: 0.7,
    });
    const peach = cssColor("--peach", "#ffb38a");
    const primary = new THREE.MeshStandardMaterial({ color: peach, roughness: 0.55 });
    const secondary = new THREE.MeshStandardMaterial({
      color: new THREE.Color(peach).lerp(new THREE.Color(bodyColor), 0.45),
      roughness: 0.55,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: "#9aa0a8",
      roughness: 0.35,
      metalness: 0.6,
    });
    const plateMat = new THREE.MeshStandardMaterial({
      color: dark ? "#3a3d44" : "#2c2f35",
      roughness: 0.8,
    });

    scene.add(new THREE.HemisphereLight("#ffffff", "#30333a", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    const back = new THREE.DirectionalLight("#ffffff", 0.5);
    back.position.set(-2, 2, -3);
    scene.add(back);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.5, 64),
      new THREE.MeshBasicMaterial({
        color: dark ? "#000000" : "#5a4a3a",
        transparent: true,
        opacity: dark ? 0.22 : 0.12,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.001;
    scene.add(floor);

    const rig = buildRig(body, joint, primary);
    scene.add(rig.root);
    muscles.forEach((m, i) => {
      for (const mesh of rig.muscles.get(m) ?? []) {
        mesh.visible = true;
        mesh.material = i === 0 ? primary : secondary;
      }
    });

    const motion = motionFor(animation, pattern, equipment);
    const ph = phases(tempo ?? motion.tempo ?? null);

    // props
    const has = (s: string) => equipment.includes(s);
    let bar: THREE.Group | null = null;
    if (has("barbell") || has("ez-bar") || has("smith-machine")) {
      bar = barbell(metal, plateMat, has("ez-bar") ? 1.2 : 1.6);
      scene.add(bar);
    } else if (has("dumbbells")) {
      for (const h of rig.hand) {
        const d = dumbbell(metal, plateMat);
        d.position.y = -0.03;
        h.add(d);
      }
    } else if (has("kettlebell")) {
      const kb = ball(0.09, plateMat);
      kb.position.y = -0.13;
      rig.hand[0].add(kb);
    }
    if (motion.props?.includes("bench")) {
      const b = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.1, 1.25, 3, 0.04), plateMat);
      b.position.set(0, 0.42, -0.42);
      scene.add(b);
      for (const z of [0, -0.85]) {
        const leg = new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.38, 0.06, 2, 0.02), plateMat);
        leg.position.set(0, 0.19, z);
        scene.add(leg);
      }
    }
    if (motion.props?.includes("bar") && motion.anchor.kind === "hands") {
      const pb = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.3, 12), metal);
      pb.rotation.z = Math.PI / 2;
      pb.position.set(0, motion.anchor.y + 0.01, 0);
      scene.add(pb);
    }
    if (motion.props?.includes("dips") && motion.anchor.kind === "hands") {
      const y = motion.anchor.y;
      for (const sx of [1, -1]) {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.8, 12), metal);
        rail.rotation.x = Math.PI / 2;
        rail.position.set(sx * 0.27, y, 0.05);
        scene.add(rail);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, y, 12), metal);
        post.position.set(sx * 0.27, y / 2, -0.3);
        scene.add(post);
      }
    }

    // frame the movement: the box over both ends of the rep
    place(rig, motion, motion.a);
    const box = new THREE.Box3().setFromObject(rig.root);
    place(rig, motion, motion.b);
    box.union(new THREE.Box3().setFromObject(rig.root));
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dist = Math.max(2.4, Math.max(size.x, size.y, size.z) * 2.1);
    controls.target.copy(center);
    const setView = (v: View) => {
      const dir =
        v === "front"
          ? new THREE.Vector3(0, 0.12, 1)
          : v === "side"
            ? new THREE.Vector3(1, 0.12, 0)
            : new THREE.Vector3(0.75, 0.3, 0.85);
      camera.position.copy(center).add(dir.normalize().multiplyScalar(dist));
      camera.lookAt(center);
      controls.update();
    };
    setView(motion.side ? "angle" : "front");

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let speed = slowRef.current ? 0.3 : 1;
    let stopped = pausedRef.current;
    let t = 0;
    let last = performance.now();
    let raf = 0;
    let onScreen = true;
    const frame = (now: number) => {
      raf = 0;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!stopped) t += dt * speed;
      const p = poseAt(motion, ph, t);
      place(rig, motion, p);
      if (bar) {
        if (motion.barOn === "back") bar.position.copy(rig.barBack.getWorldPosition(tmp));
        else bar.position.copy(mid(points(rig, "hands")));
      }
      renderer.render(scene, camera);
      schedule();
    };
    const schedule = () => {
      if (!raf && onScreen && !document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    const io = new IntersectionObserver((es) => {
      onScreen = es.some((e) => e.isIntersecting);
      schedule();
    });
    io.observe(el);
    const vis = () => schedule();
    document.addEventListener("visibilitychange", vis);
    schedule();

    api.current = {
      view: setView,
      slow: (s) => {
        speed = s ? 0.3 : 1;
      },
      pause: (p) => {
        stopped = p;
      },
    };

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", vis);
      controls.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of [body, joint, primary, secondary, metal, plateMat]) m.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
  }, [animation, pattern, tempo, equipmentKey, musclesKey]);

  if (failed)
    return (
      <div className="mannequin-off">
        This browser can't draw 3D (WebGL is off), so the figure isn't shown. The steps beside it
        say it all.
      </div>
    );
  return (
    <div className="mannequin">
      <div className="mannequin-view" ref={host} style={{ height: props.height ?? 380 }} />
      <div className="row wrap mannequin-tools">
        <button type="button" className="pill small" onClick={() => api.current?.view("front")}>
          Front
        </button>
        <button type="button" className="pill small" onClick={() => api.current?.view("side")}>
          Side
        </button>
        <button type="button" className="pill small" onClick={() => api.current?.view("angle")}>
          Three-quarter
        </button>
        <button
          type="button"
          className={`pill small ${slow ? "on" : ""}`}
          aria-pressed={slow}
          onClick={() => {
            setSlow(!slow);
            api.current?.slow(!slow);
          }}
        >
          Slow motion
        </button>
        <button
          type="button"
          className={`pill small ${paused ? "on" : ""}`}
          aria-pressed={paused}
          onClick={() => {
            setPaused(!paused);
            api.current?.pause(!paused);
          }}
        >
          {paused ? "Play" : "Pause"}
        </button>
        <span className="xs faint">Drag to turn it</span>
      </div>
    </div>
  );
}
