// Lightweight rigid-sphere simulation in the present's moving coordinate frame.
// Velocities belong to individual paper balls; gravity changes with the actual
// box orientation. The six surfaces and sphere contacts resolve penetration.
const RESTITUTION = .22;
const WALL_FRICTION = .84;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function collideWall(ball, axis, bound, direction, friction = WALL_FRICTION) {
  const p = ball.pos, v = ball.vel;
  if (direction * (p[axis] - bound) <= 0) return;
  p[axis] = bound;
  if (direction * v[axis] > 0) {
    v[axis] = -v[axis] * RESTITUTION;
    for (const other of ["x", "y", "z"]) if (other !== axis) v[other] *= friction;
  }
}

function walls(b, bounds, closed, pouring) {
  const r = b.radius;
  // During the pour the paper slides along the walls. Do not bleed away
  // its outward speed on every small lateral contact in the solver.
  const friction = pouring ? .992 : WALL_FRICTION;
  if (!(pouring && b.pos.y >= bounds.y + r * .74)) {
    collideWall(b, "x", -bounds.x + r, -1, friction);
    collideWall(b, "x", bounds.x - r, 1, friction);
    collideWall(b, "z", -bounds.z + r, -1, friction);
    collideWall(b, "z", bounds.z - r, 1, friction);
  }
  collideWall(b, "y", -bounds.y + r, -1, friction);
  if (closed) collideWall(b, "y", bounds.y - r, 1, friction);
}

function spheres(a, b) {
  const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z;
  const minDist = a.radius + b.radius;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= minDist) return;
  const nx = dist > 1e-7 ? dx / dist : 1;
  const ny = dist > 1e-7 ? dy / dist : 0;
  const nz = dist > 1e-7 ? dz / dist : 0;
  const offset = (minDist - dist) * .50;
  a.pos.x -= nx * offset; a.pos.y -= ny * offset; a.pos.z -= nz * offset;
  b.pos.x += nx * offset; b.pos.y += ny * offset; b.pos.z += nz * offset;
  const rel = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny + (b.vel.z - a.vel.z) * nz;
  if (rel < 0) {
    const impact = -(1 + RESTITUTION) * rel * .5;
    a.vel.x -= impact * nx; a.vel.y -= impact * ny; a.vel.z -= impact * nz;
    b.vel.x += impact * nx; b.vel.y += impact * ny; b.vel.z += impact * nz;
  }
}

export function stepGiftPhysics(balls, dt, { bounds, gravity, inertial, closed, pouring = false }) {
  const steps = Math.max(1, Math.ceil(Math.min(dt, .06) / (1 / 120)));
  const h = Math.min(dt, .06) / steps;
  const damping = Math.exp(-.65 * h);
  for (let j = 0; j < steps; j++) {
    for (const b of balls) {
      b.vel.x = clamp((b.vel.x + (gravity.x + inertial.x) * h) * damping, -9, 9);
      b.vel.y = clamp((b.vel.y + (gravity.y + inertial.y) * h) * damping, -9, 9);
      b.vel.z = clamp((b.vel.z + (gravity.z + inertial.z) * h) * damping, -9, 9);
      b.pos.x += b.vel.x * h; b.pos.y += b.vel.y * h; b.pos.z += b.vel.z * h;
      walls(b, bounds, closed, pouring);
    }
    // Multiple solver iterations avoid overlaps in a crowded seven-ball box.
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) spheres(balls[i], balls[j]);
      for (const b of balls) walls(b, bounds, closed, pouring);
    }
  }
}
