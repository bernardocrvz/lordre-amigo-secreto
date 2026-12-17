import * as THREE from "three";
import { updatePaperFrame, setPaperRevealed } from "./paper.js";
import { stepGiftPhysics } from "./gift-physics.js";
import { setSceneCaption } from "./scene-caption.js";

const W = 1.34, H = 0.78, D = 1.08, WALL = 0.045;
const TOP = H / 2;
const LID_OPEN_ANGLE = 2.94; // fold the lid almost flat behind the box
const FLOOR_Y = -.1;
const BOUNDS = { x: W / 2 - WALL, y: TOP - .014, z: D / 2 - WALL };
export const LOCAL_PAPER_RADIUS = .18;
export const getGiftBoxScale = aspect => Math.min(.96, Math.max(.34, aspect));
const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const range = (t, a, b) => smooth((t - a) / Math.max(0.001, b - a));
const mix = THREE.MathUtils.lerp;

function block(parent, material, w, h, d, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// A curved, folded satin strip, not a flat bow decal.
function ribbon(parent, material, points, width, twist = 0) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const vertices = [], indices = [];
  const rows = 36;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, p = curve.getPoint(t), tangent = curve.getTangent(t);
    const side = new THREE.Vector3(0, 0, 1);
    side.addScaledVector(tangent, -side.dot(tangent)).normalize();
    side.applyAxisAngle(tangent, Math.sin(Math.PI * t) * twist);
    const half = width * (0.34 + 0.66 * Math.sin(Math.PI * t)) / 2;
    for (const s of [-1, 1]) {
      const v = p.clone().addScaledVector(side, s * half);
      vertices.push(v.x, v.y, v.z);
    }
    if (i < rows) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function makeGift() {
  const group = new THREE.Group(), lid = new THREE.Group();
  const outer = new THREE.MeshStandardMaterial({ color: 0xf3eee7, roughness: 0.76 });
  const inner = new THREE.MeshStandardMaterial({ color: 0xe6dbcb, roughness: 0.94 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xfff9ee, roughness: 0.65 });
  const red = new THREE.MeshStandardMaterial({ color: 0x980406, roughness: 0.36, metalness: 0.12, side: THREE.DoubleSide });
  // Hollow box with four walls, a separate bottom and visible inner lining.
  block(group, inner, W, WALL, D, 0, -TOP + WALL / 2, 0);
  for (const side of [-1, 1]) {
    block(group, outer, W, H, WALL, 0, 0, side * (D - WALL) / 2);
    block(group, outer, WALL, H, D - 2 * WALL, side * (W - WALL) / 2, 0, 0);
    block(group, inner, W - 2 * WALL, H - WALL, 0.007, 0, WALL / 2, side * (D / 2 - WALL - 0.004));
    block(group, inner, 0.007, H - WALL, D - 2 * WALL, side * (W / 2 - WALL - 0.004), WALL / 2, 0);
    block(group, rim, W + .012, .022, WALL + .014, 0, TOP, side * (D - WALL) / 2);
    block(group, rim, WALL + .014, .022, D - 2 * WALL, side * (W - WALL) / 2, TOP, 0);
    block(group, red, .20, H, .007, 0, 0, side * (D / 2 + .004));
    block(group, red, .007, H, .20, side * (W / 2 + .004), 0, 0);
  }
  block(group, red, .20, .008, D, 0, -TOP - .005, 0);
  block(group, red, W, .009, .20, 0, -TOP - .006, 0);
  // The lid has an overhanging lip, crossing ribbon and sculpted bow.
  block(lid, outer, W + .10, .10, D + .10, 0, .03, 0);
  block(lid, rim, W + .105, .018, D + .105, 0, .088, 0);
  block(lid, red, .20, .009, D + .11, 0, .102, 0);
  block(lid, red, W + .11, .010, .20, 0, .106, 0);
  for (const side of [-1, 1]) {
    block(lid, red, .20, .10, .007, 0, .03, side * (D + .11) / 2);
    block(lid, red, .007, .10, .20, side * (W + .11) / 2, .03, 0);
    ribbon(lid, red, [[0,.16,0],[side*.19,.34,-.08],[side*.42,.31,-.03],[side*.43,.18,.08],[side*.18,.145,.09],[0,.16,0]], .18, side * .47);
    ribbon(lid, red, [[0,.155,0],[side*.13,.14,.12],[side*.27,.13,.23],[side*.42,.095,.35]], .16, side * .25);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 14), red);
  knot.position.y = .17;
  knot.scale.set(.105, .062, .095);
  knot.castShadow = true;
  lid.add(knot);
  group.add(lid);
  group.visible = true;
  return { group, lid };
}

// Native scene interaction: flat letter enters from the left, user taps to
// crumple and drags the resulting sphere before releasing it into the box.
function focusPose(camera, flatSize, outside = false) {
  const depth = 1.85;
  const viewH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * depth;
  const viewW = viewH * camera.aspect;
  const wide = camera.aspect >= 1.12;
  camera.updateMatrixWorld(true);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const normal = forward.clone().negate();
  const quat = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(normal, up), normal, up),
  );
  const scale = Math.min(viewH * (wide ? .58 : .49) / flatSize.depth, viewW * (wide ? .55 : .86) / flatSize.width);
  const pos = camera.position.clone().addScaledVector(forward, depth)
    .addScaledVector(up, viewH * (wide ? .08 : .19))
    .addScaledVector(right, viewW * (outside ? (wide ? -.30 : -.18) : wide ? -.16 : 0));
  return { pos, quat, scale: scale * (outside ? .7 : 1) };
}

export function createGiftIntro({ scene, camera, canvas, papers, animData, flatSize, closedScale, crumpleCenter, collisionRadius, boxScale, release, complete, onPhase }) {
  const { group, lid } = makeGift();
  scene.add(group);
  const count = papers.length, maxFrame = animData.frameCount - 1;
  const balls = [];
  const rotations = papers.map((_, i) => new THREE.Quaternion().setFromEuler(new THREE.Euler(.16 + i * .17, i * .61, -.22 + i * .12)));
  const gestureStatus = document.getElementById("gesture-status");
  let phase = "closed", time = 0, index = 0, inserted = 0, released = 0;
  const automatic = new URLSearchParams(location.search).get("auto") === "1";
  let finished = false, drag = null, dragCenter = null, throwFrom = null;
  // Every crumpled paper keeps one physical scale from the hand to the box
  // and from the box to the floor. The gift's dimensions stay fixed in world space.
  const ballScale = closedScale, holdScale = closedScale;
  const localRadius = collisionRadius / boxScale;
  let previousBoxPosition = null, previousVelocity = new THREE.Vector3();
  let boxVelocity = new THREE.Vector3();
  let neutral = false;
  const raycaster = new THREE.Raycaster(), cursor = new THREE.Vector2();
  const dragPlane = new THREE.Plane();

  for (const p of papers) {
    p.state = "intro";
    p.mesh.visible = false; // no preview gallery: the gift is alone at first
    p.mesh.frustumCulled = false;
    p.mesh.castShadow = false;
    setPaperRevealed(p, true);
    p.frameIdx = 0;
    updatePaperFrame(p, animData, 0);
  }
  function paperPose(p, center, quat, scale, fraction) {
    p.mesh.visible = true;
    p.mesh.quaternion.copy(quat);
    p.mesh.scale.setScalar(scale);
    p.mesh.position.copy(center).sub(crumpleCenter.clone().multiplyScalar(scale * fraction).applyQuaternion(quat));
  }
  function setFrame(p, f) {
    if (Math.abs(p.frameIdx - f) < 1e-6) return;
    p.frameIdx = f;
    updatePaperFrame(p, animData, f);
  }
  function updateUI() {
    const copy = {
      closed: "Toque na caixa de presente.",
      opening: "Abrindo a caixa.",
      entering: "A próxima wishlist está chegando.",
      inspect: "Toque na carta para amassar.",
      crumpling: "Amassando a wishlist.",
      packed: "Toque na bolinha ou arraste e solte para jogar na caixa.",
      throwing: "O papel está entrando na caixa.",
      settling: "Preparando a próxima wishlist.",
      closing: "Todos os papéis estão na caixa.",
      shaking: "Misturando os papéis.",
      lifting: "Preparando para despejar.",
      pouring: "Os papéis estão caindo.",
      exiting: "Quase pronto.",
    }[phase];
    gestureStatus.textContent = copy;
    if (phase === "inspect") {
      const tap = matchMedia("(pointer: coarse)").matches ? "Toque" : "Clique";
      setSceneCaption(tap + " no papel para amassá-lo.", "Depois, arraste até a caixa.");
    } else if (phase === "packed") {
      setSceneCaption("Arraste a bolinha até a caixa e solte.");
    } else {
      setSceneCaption();
    }
    canvas.setAttribute("aria-label", copy);
    canvas.style.cursor = phase === "closed" || phase === "inspect" ? "pointer" : phase === "packed" ? "grab" : "";
    document.body.classList.toggle("gift-focus", phase !== "closed");
  }
  function change(next) { phase = next; time = 0; updateUI(); onPhase?.(next); }
  function nextLetter() {
    if (index >= count) { change("closing"); return; }
    neutral = false;
    drag = null;
    dragCenter = null;
    change("entering");
  }
  function action() {
    if (phase === "closed") change("opening");
    else if (phase === "inspect") change("crumpling");
    else if (phase === "packed") {
      throwFrom = (dragCenter || readyCenter()).clone();
      drag = null;
      dragCenter = null;
      change("throwing");
    }
  }
  function keyboardAction(event) {
    if ((event.key === "Enter" || event.key === " ") && ["closed", "inspect", "packed"].includes(phase)) {
      event.preventDefault();
      action();
    }
  }
  function pointerRay(event) {
    const rect = canvas.getBoundingClientRect();
    cursor.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(cursor, camera);
  }
  function readyCenter() {
    const center = focusPose(camera, flatSize).pos;
    // A restrained, organic motion on the waiting object replaces labels
    // and buttons: the paper and ball visually invite the next touch.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    return center.addScaledVector(up, .014 * Math.sin(time * 2.8));
  }
  function hit(event, mesh, recursive = false) {
    pointerRay(event);
    mesh.updateMatrixWorld(true);
    if (raycaster.intersectObject(mesh, recursive).length > 0) return true;
    if (recursive || !["inspect","packed"].includes(phase)) return false;
    // Gentle hit slop for touch: the rough edges and folded geometry should
    // never make a paper or small ball frustratingly difficult to select.
    const rect = canvas.getBoundingClientRect();
    const center = readyCenter();
    const projected = center.clone().project(camera);
    const dx = Math.abs(cursor.x - projected.x) * rect.width / 2;
    const dy = Math.abs(cursor.y - projected.y) * rect.height / 2;
    const distance = center.distanceTo(camera.position);
    const px = rect.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * distance);
    if (phase === "packed") {
      const radius = Math.max(34, collisionRadius * holdScale / closedScale * px + 18);
      return Math.hypot(dx, dy) <= radius;
    }
    return dx <= flatSize.width * mesh.scale.x * px / 2 + 16
      && dy <= flatSize.depth * mesh.scale.x * px / 2 + 16;
  }
  function down(event) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (phase === "closed" && hit(event, group, true)) { event.preventDefault(); action(); return; }
    if (phase === "inspect" && hit(event, papers[index].mesh)) { event.preventDefault(); action(); return; }
    if (phase !== "packed" || !hit(event, papers[index].mesh)) return;
    event.preventDefault();
    const center = readyCenter();
    dragPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), center);
    const onPlane = raycaster.ray.intersectPlane(dragPlane, new THREE.Vector3());
    if (!onPlane) return;
    drag = { id: event.pointerId, offset: center.clone().sub(onPlane) };
    dragCenter = center.clone();
    try { canvas.setPointerCapture(event.pointerId); } catch {}
    canvas.style.cursor = "grabbing";
  }
  function move(event) {
    if (!drag || event.pointerId !== drag.id || phase !== "packed") return;
    event.preventDefault();
    pointerRay(event);
    const target = raycaster.ray.intersectPlane(dragPlane, new THREE.Vector3());
    if (target) dragCenter.copy(target.add(drag.offset));
  }
  function up(event) {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    try { canvas.releasePointerCapture(event.pointerId); } catch {}
    action(); // A tap or a released drag performs the toss, from that position.
  }
  function cancel(event) {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    dragCenter = null;
    canvas.style.cursor = "grab";
  }
  canvas.addEventListener("keydown", keyboardAction);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", cancel);

  function renderBox(dt) {
    const wide = camera.aspect >= 1.12;
    // The smaller centered gift fits the entire portrait viewport, including
    // the bow. It stays above the floor, never rises from under it.
    const baseY = FLOOR_Y + (TOP + .014) * boxScale;
    const open = phase === "closed" ? 0 : phase === "opening" ? range(time, 0, .92) : 1;
    const shake = phase === "shaking" ? Math.sin(Math.PI * clamp(time / 1.72)) : 0;
    const wave = time * Math.PI * 2 * 3.1;
    const lift = phase === "lifting" ? range(time, 0, .72) : ["pouring","exiting"].includes(phase) ? 1 : 0;
    const tip = phase === "pouring" ? range(time, 0, .70) : phase === "exiting" ? 1 : 0;
    const exit = phase === "exiting" ? range(time, 0, .85) : 0;
    const loadX = wide ? Math.min(.92, camera.aspect * .58) : 0;
    const loadZ = wide ? .38 : .83;
    group.scale.setScalar(boxScale * (1 - exit * .18));
    group.position.set(
      mix(loadX * open, 0, lift) + .105 * shake * Math.sin(wave) - .12 * exit,
      mix(baseY, 1.27, lift) + .13 * shake + .05 * shake * Math.abs(Math.cos(wave)) + 1.34 * exit,
      mix(mix(-.10, loadZ, open), -.31, lift) - .35 * exit,
    );
    // Increasing tilt immediately changes the local gravity vector. The
    // box balls are NOT parented to / animated from fixed slots.
    group.rotation.set(
      .11 * shake * Math.cos(wave) + tip * 2.68 + (phase === "pouring" && time > .70 ? .035 * Math.sin((time - .70) * 7) : 0),
      -.23 + .10 * shake * Math.sin(wave),
      .19 * shake * Math.sin(wave) + .08 * tip,
    );
    let angle = LID_OPEN_ANGLE * open;
    if (phase === "closing") angle = LID_OPEN_ANGLE * (1 - range(time, 0, .48));
    if (phase === "shaking") angle = 0;
    if (phase === "lifting") angle = LID_OPEN_ANGLE * range(time, 0, .72);
    if (phase === "pouring" || phase === "exiting") angle = LID_OPEN_ANGLE;
    // Back-edge hinged lid (true pivot, rather than a floating lid).
    lid.position.set(0, TOP + .035 + D / 2 * Math.sin(angle), -D / 2 + D / 2 * Math.cos(angle));
    lid.rotation.set(-angle, 0, 0);
    group.updateMatrixWorld(true);
    if (!dt || !previousBoxPosition) {
      previousBoxPosition = group.position.clone();
      previousVelocity.set(0,0,0);
      boxVelocity.set(0,0,0);
      return new THREE.Vector3();
    }
    boxVelocity.copy(group.position).sub(previousBoxPosition).divideScalar(dt);
    const acceleration = boxVelocity.clone().sub(previousVelocity).divideScalar(dt);
    previousVelocity.copy(boxVelocity);
    previousBoxPosition.copy(group.position);
    // Inertial response to the actual box translation, bounded for resize
    // events and sudden frame timing changes.
    return acceleration.applyQuaternion(group.quaternion.clone().invert()).divideScalar(Math.max(boxScale, .01)).multiplyScalar(-1).clampLength(0, 18);
  }
  function insertionPoint(i) {
    return new THREE.Vector3(((i % 3) - 1) * .23, TOP + localRadius + .04, ((i % 2) - .5) * .24);
  }
  function renderActive() {
    if (index >= count || !["entering","inspect","crumpling","packed","throwing"].includes(phase)) return;
    const p = papers[index];
    const focus = focusPose(camera, flatSize);
    const outside = focusPose(camera, flatSize, true);
    let center = focus.pos.clone(), orientation = focus.quat.clone(), scale = focus.scale, fraction = 0;
    if (phase === "entering") {
      const n = range(time, 0, .53);
      center.lerpVectors(outside.pos, focus.pos, n);
      scale = mix(outside.scale, focus.scale, n);
    }
    if (phase === "crumpling" || phase === "packed" || phase === "throwing") {
      fraction = phase === "crumpling" ? range(time, 0, .72) : 1;
      setFrame(p, fraction * maxFrame);
      orientation.slerp(rotations[index], fraction);
      scale = mix(focus.scale, holdScale, fraction);
      if (fraction > .83 && !neutral) { setPaperRevealed(p, false); neutral = true; }
    }
    if (phase === "inspect") center.copy(readyCenter());
    if (phase === "packed") center.copy(dragCenter || readyCenter());
    if (phase === "throwing") {
      const t = clamp(time / .68), n = smooth(t);
      const target = group.localToWorld(insertionPoint(index));
      center.lerpVectors(throwFrom, target, n);
      center.y += Math.sin(n * Math.PI) * .19;
      scale = mix(holdScale, ballScale, n);
      p.mesh.castShadow = true;
    }
    paperPose(p, center, orientation, scale, fraction);
  }
  function addBall() {
    const p = papers[index];
    setFrame(p, maxFrame);
    setPaperRevealed(p, false);
    balls.push({
      paper: p,
      pos: insertionPoint(index),
      vel: new THREE.Vector3((Math.random() - .5) * .50, -1.18, (Math.random() - .5) * .55),
      rotation: group.quaternion.clone().invert().multiply(rotations[index]),
      radius: localRadius,
    });
    inserted++;
    change("settling");
  }
  function simulateBalls(dt, inertial) {
    if (!balls.length) return;
    const inverse = group.quaternion.clone().invert();
    const gravity = new THREE.Vector3(0, -7, 0).applyQuaternion(inverse).divideScalar(boxScale);
    // As the moving box passes horizontal, a single quick outward pulse
    // loosens the entire cluster. Contacts and wall collisions still govern
    // the exit; the actual paper meshes keep their size and momentum.
    const pouring = phase === "pouring";
    if (pouring) {
      const drive = range(time, .36, .58);
      gravity.y += 13.5 * drive / boxScale;
      // A tiny lateral jiggle prevents two crumpled shapes from bridging.
      inertial.x += Math.sin(time * 21) * 1.25 * drive;
      inertial.z += Math.cos(time * 17) * .9 * drive;
    }
    stepGiftPhysics(balls, dt, { bounds: BOUNDS, gravity, inertial, pouring,
      closed: phase === "shaking" || (phase === "closing" && time > .32) });
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      const rolling = new THREE.Vector3(b.vel.z, 0, -b.vel.x);
      if (rolling.lengthSq() > 1e-5) {
        const angle = Math.min(.35, rolling.length() * dt / b.radius);
        b.rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(rolling.normalize(), angle));
      }
      const worldCenter = group.localToWorld(b.pos.clone());
      const orientation = group.quaternion.clone().multiply(b.rotation);
      const spilling = phase === "pouring";
      paperPose(b.paper, worldCenter, orientation, closedScale, 1);
      b.paper.mesh.castShadow = true;
      if (spilling && b.pos.y >= TOP + b.radius * .75) {
        // Handoff at the open mouth, with the velocity from the simulation.
        paperPose(b.paper, worldCenter, orientation, closedScale, 1);
        const worldV = b.vel.clone().multiplyScalar(boxScale).applyQuaternion(group.quaternion).add(boxVelocity).clampLength(0, 4.5);
        b.paper.mesh.frustumCulled = true;
        balls.splice(i, 1);
        release(b.paper, released++, worldV);
      }
    }
  }
  function finish(skip = false) {
    if (finished) return;
    finished = true;
    document.body.classList.remove("gift-focus");
    setSceneCaption();
    canvas.style.cursor = "";
    canvas.removeEventListener("keydown", keyboardAction);
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerup", up);
    canvas.removeEventListener("pointercancel", cancel);
    scene.remove(group);
    const materials = new Set();
    group.traverse((child) => {
      if (child.isMesh) { child.geometry.dispose(); materials.add(child.material); }
    });
    for (const mat of materials) mat.dispose();
    for (const p of papers) {
      p.mesh.visible = true;
      p.mesh.frustumCulled = true;
      p.mesh.castShadow = true;
    }
    complete(skip);
  }
  function transition() {
    if (phase === "closed" && time > 1.28) change("opening");
    else if (phase === "opening" && time >= .92) nextLetter();
    else if (phase === "entering" && time >= .53) change("inspect");
    else if (phase === "inspect" && automatic && time >= .65) action();
    else if (phase === "crumpling" && time >= .72) change("packed");
    else if (phase === "packed" && automatic && !drag && time >= .34) action();
    else if (phase === "throwing" && time >= .68) addBall();
    else if (phase === "settling" && time >= .32) { index++; nextLetter(); }
    else if (phase === "closing" && time >= .48) change("shaking");
    else if (phase === "shaking" && time >= 1.72) change("lifting");
    else if (phase === "lifting" && time >= .72) change("pouring");
    else if (phase === "pouring" && released === count) change("exiting");
    else if (phase === "exiting" && time >= .85) finish();
  }
  updateUI();
  renderBox(0);
  return {
    update(dt) {
      if (finished) return;
      const step = Math.min(Math.max(dt, 0), .05);
      time += step;
      const inertial = renderBox(step);
      renderActive();
      simulateBalls(step, inertial);
      transition();
    },
    skip() { finish(true); },
    get finished() { return finished; },
  };
}
