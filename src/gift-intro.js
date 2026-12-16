import * as THREE from "three";
import { updatePaperFrame, setPaperRevealed } from "./paper.js";

const W = 1.34, H = 0.78, D = 1.08, WALL = 0.045;
const TOP = H / 2;
// One participant at a time: approach, hold, crumple, fly into the gift.
const GALLERY_END = 2.15;
const FOCUS_IN = .40, FOCUS_HOLD = .65, CRUMPLE = .60, LOAD_DURATION = .66;
const STEP = FOCUS_IN + FOCUS_HOLD + CRUMPLE + LOAD_DURATION + .10;
const FLOOR_Y = -.1;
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

function shuffle(list) {
  const order = list.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Computes a camera-facing gallery; all seven sheets fit on portrait and landscape.
function gallery(camera, n, flatSize, index, t) {
  const rows = camera.aspect >= 1.2 ? [n] : camera.aspect < 0.85 ? (n > 6 ? [3, 2, n - 5] : [Math.ceil(n / 2), Math.floor(n / 2)]) : n <= 4 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
  const actualRows = rows.filter((v) => v > 0);
  const cols = Math.max(...actualRows);
  const depth = 2.05;
  const viewH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * depth;
  const viewW = viewH * camera.aspect;
  const usableH = viewH * .43;
  const scale = Math.min(viewW * .91 / (cols * flatSize.width * 1.08), usableH / (actualRows.length * flatSize.depth * 1.09));
  let row = 0, remaining = index;
  while (row < actualRows.length - 1 && remaining >= actualRows[row]) {
    remaining -= actualRows[row++];
  }
  const cellW = flatSize.width * scale * 1.10;
  const cellH = flatSize.depth * scale * 1.10;
  const x = (remaining - (actualRows[row] - 1) / 2) * cellW;
  const y = ((actualRows.length - 1) / 2 - row) * cellH + viewH * .19;
  camera.updateMatrixWorld(true);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(forward.clone().negate(), up), forward.clone().negate(), up));
  const entry = range(t, index * .055, .45 + index * .055);
  const pos = camera.position.clone().addScaledVector(forward, depth + (1 - entry) * .10)
    .addScaledVector(right, x).addScaledVector(up, y - (1 - entry) * viewH * .055);
  const slant = [0.018, -0.025, .014, -.016, .02, -.018, .01][index % 7];
  facing.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), slant));
  return { pos, quat: facing, scale: scale * mix(.94, 1, entry) };
}

// The active letter is much larger, centered above the gift. The remaining
// letters slide away, flat and unchanged, until their own turn.
function focusPose(camera, flatSize, outside = false) {
  const depth = 1.82;
  const viewH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * depth;
  const viewW = viewH * camera.aspect;
  camera.updateMatrixWorld(true);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const normal = forward.clone().negate();
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(normal, up), normal, up));
  const scale = Math.min(viewH * .57 / flatSize.depth, viewW * .82 / flatSize.width);
  const pos = camera.position.clone().addScaledVector(forward, depth)
    .addScaledVector(up, viewH * .18)
    .addScaledVector(right, outside ? -viewW * .85 : 0);
  return { pos, quat, scale: scale * (outside ? .64 : 1) };
}

export function createGiftIntro({ scene, camera, papers, animData, flatSize, closedScale, crumpleCenter, collisionRadius, release, complete }) {
  const gift = makeGift(), { group, lid } = gift;
  scene.add(group);
  const count = papers.length;
  const maxFrame = animData.frameCount - 1;
  const loadEnd = GALLERY_END + (count - 1) * STEP + FOCUS_IN + FOCUS_HOLD + CRUMPLE + LOAD_DURATION;
  const closeEnd = loadEnd + .42;
  const shakeEnd = closeEnd + 1.65;
  const tipStart = shakeEnd + .45, tipEnd = tipStart + .62;
  const dropStart = tipEnd - .09, dropStep = .135;
  const dropEnd = dropStart + (count - 1) * dropStep;
  const end = dropEnd + .78;
  const releaseOrder = shuffle(papers.map((_, i) => i));
  const releaseIndex = new Map(releaseOrder.map((i, slot) => [i, slot]));
  const released = new Set();
  const neutral = new Set();
  let clock = 0, finished = false;

  const ballRotations = papers.map((_, i) => new THREE.Quaternion().setFromEuler(new THREE.Euler(.16 + i * .17, i * .61, -.22 + i * .12)));
  for (const p of papers) {
    p.state = "intro";
    p.mesh.frustumCulled = false; // VAT bounds change every frame.
    p.mesh.castShadow = false;
    setPaperRevealed(p, true);
    p.frameIdx = 0;
    updatePaperFrame(p, animData, 0);
  }
  function paperPose(p, center, quat, scale, fraction) {
    p.mesh.quaternion.copy(quat);
    p.mesh.scale.setScalar(scale);
    p.mesh.position.copy(center).sub(crumpleCenter.clone().multiplyScalar(scale * fraction).applyQuaternion(quat));
  }
  function slot(i) {
    return new THREE.Vector3(((i % 3) - 1) * .33, -TOP + .18 + (i >= 6 ? .24 : 0), (Math.floor(i / 3) % 2 - .5) * .40);
  }
  function mouth(i) {
    return new THREE.Vector3(((i % 3) - 1) * .23, TOP + .12, ((i % 2) - .5) * .22);
  }
  function removeGift() {
    scene.remove(group);
    const materials = new Set();
    group.traverse((child) => {
      if (child.isMesh) { child.geometry.dispose(); materials.add(child.material); }
    });
    for (const mat of materials) mat.dispose();
  }
  function finish(skip = false) {
    if (finished) return;
    finished = true;
    removeGift();
    document.body.classList.remove("gift-focus");
    for (const p of papers) {
      p.mesh.visible = true;
      p.mesh.frustumCulled = true;
      p.mesh.castShadow = true;
    }
    complete(skip);
  }
  function render(t) {
    if (finished) return;
    // Always present, resting on the red floor. Only lift it when mixing
    // is complete and it needs to tip over; no entrance from beneath stage.
    const boxScale = Math.min(.91, Math.max(.46, camera.aspect / .72));
    const boxZ = .68 + (.91 - boxScale) * .72;
    const floorCenter = FLOOR_Y + (TOP + .022) * boxScale;
    const ballScale = Math.min(closedScale, .145 * boxScale * closedScale / Math.max(.09, collisionRadius));
    const exit = range(t, dropEnd + .10, end);
    const shaking = t >= closeEnd && t < shakeEnd;
    const sh = shaking ? Math.sin(Math.PI * (t - closeEnd) / (shakeEnd - closeEnd)) : 0;
    const wave = (t - closeEnd) * 2 * Math.PI * 3.1;
    const tilt = range(t, tipStart, tipEnd);
    const lift = range(t, shakeEnd, tipStart);
    const settle = range(t, dropEnd + .13, end);
    const focused = t >= GALLERY_END && t < loadEnd;
    document.body.classList.toggle("gift-focus", focused);
    group.visible = true;
    group.scale.setScalar(boxScale * (1 - exit * .18));
    group.position.set(
      .13 * sh * Math.sin(wave) - .12 * exit,
      mix(floorCenter, 1.19, lift) + .18 * sh + .065 * sh * Math.abs(Math.cos(wave)) + 1.03 * exit,
      mix(boxZ, -.27, lift) - .50 * exit,
    );
    group.rotation.set(.13 * sh * Math.cos(wave) + tilt * 2.02, -.25 + .17 * sh * Math.sin(wave * .72), .22 * sh * Math.sin(wave) + .11 * tilt - settle * .18);
    // Keep the lid shut during the opening gallery. Lift it while the first
    // wishlist moves into focus, and keep it open for the seven insertions.
    const openAmount = Math.max(range(t, GALLERY_END, GALLERY_END + .56) * (1 - range(t, loadEnd, closeEnd)), range(t, shakeEnd, tipStart));
    lid.position.set(.11 * openAmount, TOP + .035 + .45 * openAmount, -.45 * openAmount);
    lid.rotation.set(-.73 * openAmount - .15 * tilt, 0, .16 * openAmount);
    group.updateMatrixWorld(true);

    for (let i = 0; i < count; i++) {
      if (released.has(i)) continue;
      const p = papers[i];
      const g = gallery(camera, count, flatSize, i, t);
      const closeup = focusPose(camera, flatSize);
      const waiting = focusPose(camera, flatSize, true);
      const turnStart = GALLERY_END + i * STEP;
      const crushStart = turnStart + FOCUS_IN + FOCUS_HOLD;
      const entryStart = crushStart + CRUMPLE;
      const cr = range(t, crushStart, entryStart);
      const entry = clamp((t - entryStart) / LOAD_DURATION);

      // Gallery: every sheet is open and visible. Other sheets slide aside
      // together, still flat, so the selected participant has the spotlight.
      if (t < turnStart) {
        const aside = i === 0 ? 0 : range(t, GALLERY_END, GALLERY_END + FOCUS_IN);
        p.mesh.visible = aside < 1;
        if (p.mesh.visible) {
          const pos = g.pos.clone().lerp(waiting.pos, aside);
          const quat = g.quat.clone().slerp(waiting.quat, aside);
          paperPose(p, pos, quat, mix(g.scale, waiting.scale, aside), 0);
        }
        continue;
      }

      p.mesh.visible = true;
      const focus = range(t, turnStart, turnStart + FOCUS_IN);
      const from = i === 0 ? g : waiting;
      const center = from.pos.clone().lerp(closeup.pos, focus);
      const face = from.quat.clone().slerp(closeup.quat, focus);
      const orientation = face.clone().slerp(ballRotations[i], cr);
      let scale = mix(mix(from.scale, closeup.scale, focus), ballScale, cr);
      // The next sheet cannot begin crumpling until the current one is inside.
      const nextFrame = cr * maxFrame;
      if (Math.abs(p.frameIdx - nextFrame) > 1e-6) {
        p.frameIdx = nextFrame;
        updatePaperFrame(p, animData, p.frameIdx);
      }
      if (cr > .84 && !neutral.has(i)) {
        setPaperRevealed(p, false);
        neutral.add(i);
      }

      if (entry > 0) {
        const target = slot(i);
        const apex = group.localToWorld(new THREE.Vector3(target.x, TOP + .36, target.z));
        const destination = group.localToWorld(target.clone());
        if (entry < .63) {
          const f = smooth(entry / .63);
          center.lerp(apex, f);
          center.y += Math.sin(f * Math.PI) * .13;
        } else {
          center.copy(apex).lerp(destination, smooth((entry - .63) / .37));
        }
        p.mesh.castShadow = true;
      }

      if (entry >= 1) {
        const local = slot(i);
        if (shaking) {
          local.x += .08 * Math.sin(wave + i * 1.7);
          local.z += .06 * Math.cos(wave + i * 2.1);
          local.y += .075 * Math.abs(Math.sin(wave + i));
        }
        const drop = dropStart + releaseIndex.get(i) * dropStep;
        const slide = range(t, Math.max(tipStart, drop - .31), drop);
        local.lerp(mouth(i), slide);
        center.copy(group.localToWorld(local));
        orientation.copy(group.quaternion).multiply(ballRotations[i]);
        scale = mix(ballScale, closedScale, slide);
        if (t >= drop) {
          paperPose(p, center, orientation, closedScale, 1);
          p.mesh.frustumCulled = true;
          p.mesh.castShadow = true;
          released.add(i);
          release(p, releaseIndex.get(i));
          continue;
        }
      }
      paperPose(p, center, orientation, scale, cr);
    }
    if (t >= end) finish();
  }
  // Initialize immediately so no frame shows already-crumpled papers.
  render(0);
  return {
    update(dt) { if (!finished) { clock += Math.min(Math.max(dt, 0), .05); render(clock); } },
    skip() { finish(true); },
    get finished() { return finished; },
  };
}
