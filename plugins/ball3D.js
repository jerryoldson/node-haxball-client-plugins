// 3D ball: draws the ball as a sphere that rolls the way it moves, only on your screen. It shows a
// classic football pattern, or a picture you pick (an equirectangular image, 2:1, like a world map).
// Needs the client API 4 (app.setDiscTexture).
//
// How it works: the texture is a sphere seen from above. Each frame the ball's movement turns its
// orientation (rolling without slipping: moving d units turns it d / radius radians), and every
// pixel of the disc looks up the point of the sphere it shows in the equirectangular map.

// Set by the client part while it runs: rebuilds the ball after a change in Settings.
let refresh = null;

module.exports = function (API) {
  const { Plugin, VariableType } = API;
  Object.setPrototypeOf(this, Plugin.prototype);
  Plugin.call(this, "ball3D", false, {
    version: "1.0",
    author: "rainy",
    description: `Draws the ball as a sphere that rolls as it moves, only on your screen.
Shows a football pattern, or the picture you pick in "picture" (an equirectangular 2:1 image, like a world map).`,
  });

  this.defineVariable({
    name: "panelColor",
    description: "Color of the ball's panels.",
    type: VariableType.Color,
    value: 0xffffff,
  });
  this.defineVariable({
    name: "spotColor",
    description: "Color of the pentagons and the seams.",
    type: VariableType.Color,
    value: 0x1e1e1e,
  });
  this.defineVariable({
    name: "picture",
    description: "A picture to wrap around the ball instead of the pattern (equirectangular, 2:1).",
    type: VariableType.File,
    value: null,
  });
  this.defineVariable({
    name: "shading",
    description: "Light and shadow on the ball.",
    type: VariableType.Boolean,
    value: true,
  });

  this.onVariableValueChange = (addon) => {
    if (addon === this) refresh?.();
  };
};

module.exports.client = function (app) {
  if (!(app.version >= 4)) {
    app.toast("ball3D needs a newer client.");
    return;
  }

  const MAP_W = 512, MAP_H = 256; // the equirectangular map
  let map = null; // Uint32Array of MAP_W * MAP_H colors (ABGR, as ImageData stores them)
  let mapToken = 0;

  // ── The football pattern ──────────────────────────────────────────────────
  // A truncated icosahedron: a pentagon around each of the 12 vertices of an icosahedron, and
  // seams along its edges. Built once on the unit sphere.
  const norm = ([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp = (a, b, t) => norm([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);

  const PHI = (1 + Math.sqrt(5)) / 2;
  const vertices = [];
  for (const s1 of [-1, 1])
    for (const s2 of [-1, 1])
      vertices.push(norm([0, s1, s2 * PHI]), norm([s1, s2 * PHI, 0]), norm([s2 * PHI, 0, s1]));
  const edgeDot = Math.max(...vertices.slice(1).map((v) => dot(vertices[0], v))); // neighbors
  const neighborsOf = (v) => vertices.filter((n) => n !== v && dot(v, n) > edgeDot - 1e-6);

  // Each pentagon: the planes of its 5 sides, normals pointing inwards.
  const pentagons = vertices.map((v) => {
    const around = neighborsOf(v);
    // Sort the neighbors around v to walk the pentagon's corners in order.
    const k = dot(around[0], v);
    const e1 = norm([around[0][0] - k * v[0], around[0][1] - k * v[1], around[0][2] - k * v[2]]);
    const e2 = cross(v, e1);
    const angle = (n) => Math.atan2(dot(n, e2), dot(n, e1));
    around.sort((a, b) => angle(a) - angle(b));
    const corners = around.map((n) => lerp(v, n, 1 / 3));
    const planes = corners.map((c, i) => {
      const m = norm(cross(c, corners[(i + 1) % corners.length]));
      return dot(m, v) < 0 ? m.map((x) => -x) : m;
    });
    return { v, planes };
  });

  // Seams between two hexagons: the middle third of every icosahedron edge.
  const seams = [];
  vertices.forEach((v, i) =>
    neighborsOf(v).forEach((n) => {
      if (vertices.indexOf(n) < i) return;
      const a = lerp(v, n, 1 / 3), b = lerp(v, n, 2 / 3);
      seams.push({ m: norm(cross(a, b)), a, b, ab: dot(a, b) });
    })
  );

  const SEAM = 0.012; // half width of a seam, in radians
  const toABGR = (rgb) => (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)) >>> 0;
  const colorOr = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);

  function patternMap() {
    const panel = toABGR(colorOr(app.variables.panelColor, 0xffffff));
    const spot = toABGR(colorOr(app.variables.spotColor, 0x1e1e1e));
    const out = new Uint32Array(MAP_W * MAP_H);
    const p = [0, 0, 0];
    for (let j = 0; j < MAP_H; j++) {
      const lat = ((j + 0.5) / MAP_H - 0.5) * Math.PI;
      for (let i = 0; i < MAP_W; i++) {
        const lon = ((i + 0.5) / MAP_W - 0.5) * 2 * Math.PI;
        p[0] = Math.cos(lat) * Math.sin(lon);
        p[1] = Math.sin(lat);
        p[2] = Math.cos(lat) * Math.cos(lon);
        let best = pentagons[0], bestDot = -2;
        for (const pent of pentagons) {
          const d = dot(p, pent.v);
          if (d > bestDot) (bestDot = d), (best = pent);
        }
        let inside = Infinity;
        for (const m of best.planes) inside = Math.min(inside, dot(p, m));
        let color = inside > -SEAM ? spot : panel;
        if (color === panel)
          for (const s of seams) {
            if (Math.abs(dot(p, s.m)) > SEAM) continue;
            if (dot(p, s.a) >= s.ab && dot(p, s.b) >= s.ab) {
              color = spot;
              break;
            }
          }
        out[j * MAP_W + i] = color;
      }
    }
    return out;
  }

  // A picture stretched to the map size.
  async function pictureMap(file) {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = MAP_W;
    canvas.height = MAP_H;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, MAP_W, MAP_H);
    bitmap.close();
    return new Uint32Array(ctx.getImageData(0, 0, MAP_W, MAP_H).data.buffer);
  }

  async function buildMap() {
    const token = ++mapToken;
    const file = app.variables.picture;
    let next = null;
    if (file instanceof Blob) {
      try {
        next = await pictureMap(file);
      } catch (error) {
        app.toast("ball3D: could not read that picture");
        console.error(error);
      }
    }
    if (token === mapToken) map = next ?? patternMap();
  }

  // ── The sphere seen from above ────────────────────────────────────────────
  // For a canvas size: the direction of the sphere each pixel shows, and its light.
  let view = null;
  function viewFor(size, shading) {
    if (view?.size === size && view.shading === shading) return view;
    const count = size * size;
    const nx = new Float32Array(count), ny = new Float32Array(count), nz = new Float32Array(count);
    const shade = new Float32Array(count), spec = new Float32Array(count);
    const inside = []; // the pixels the disc shows: the corners are cut off by its circle
    const light = norm([-0.45, -0.55, 0.7]);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const k = y * size + x;
        let px = ((x + 0.5) / size) * 2 - 1, py = ((y + 0.5) / size) * 2 - 1;
        const r2 = px * px + py * py;
        if (r2 > (1 + 3 / size) ** 2) continue;
        inside.push(k);
        let pz = 0;
        if (r2 >= 1) {
          const r = Math.sqrt(r2);
          px /= r;
          py /= r;
        } else pz = Math.sqrt(1 - r2);
        nx[k] = px;
        ny[k] = py;
        nz[k] = pz;
        if (!shading) {
          shade[k] = 1;
          continue;
        }
        const lambert = Math.max(0, px * light[0] + py * light[1] + pz * light[2]);
        shade[k] = 0.45 + 0.6 * lambert;
        spec[k] = 160 * Math.pow(lambert, 24);
      }
    const image = new ImageData(size, size);
    view = { size, shading, nx, ny, nz, shade, spec, image, pixels: new Uint32Array(image.data.buffer), inside: Int32Array.from(inside) };
    return view;
  }

  // Orientation: the rotation from the ball's own axes to the view (row-major 3x3).
  let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let last = null, turns = 0;

  // Rolling on the field (the camera looks down the z axis): moving (dx, dy) turns the ball
  // around (-dy, dx, 0) by distance / radius.
  function roll(dx, dy, radius) {
    const d = Math.hypot(dx, dy);
    if (d < 1e-6 || radius <= 0) return;
    const ax = -dy / d, ay = dx / d, angle = d / radius;
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    const Q = [
      t * ax * ax + c, t * ax * ay, s * ay,
      t * ax * ay, t * ay * ay + c, -s * ax,
      -s * ay, s * ax, c,
    ];
    const M = new Array(9);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) M[i * 3 + j] = Q[i * 3] * R[j] + Q[i * 3 + 1] * R[3 + j] + Q[i * 3 + 2] * R[6 + j];
    R = M;
    if (++turns % 120 === 0) orthonormalize();
  }

  // Rounding errors add up over many turns: keep R a rotation.
  function orthonormalize() {
    const a = norm([R[0], R[3], R[6]]);
    let b = [R[1], R[4], R[7]];
    const k = dot(a, b);
    b = norm([b[0] - k * a[0], b[1] - k * a[1], b[2] - k * a[2]]);
    const c = cross(a, b);
    R = [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
  }

  function paint(ctx, { size, disc }) {
    if (!map) return;
    if (last) {
      const dx = disc.x - last.x, dy = disc.y - last.y;
      // A jump (kick-off reset, a new game) is not rolling.
      if (Math.hypot(dx, dy) < disc.radius * 4) roll(dx, dy, disc.radius);
    }
    last = { x: disc.x, y: disc.y };

    const v = viewFor(size, !!app.variables.shading);
    const { nx, ny, nz, shade, spec, pixels, inside } = v;
    const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = R;
    const TWO_PI = 2 * Math.PI;
    for (let i = 0; i < inside.length; i++) {
      const k = inside[i];
      const x = nx[k], y = ny[k], z = nz[k];
      // The point of the ball this pixel shows: R transposed times the view direction.
      const px = r00 * x + r10 * y + r20 * z;
      const py = r01 * x + r11 * y + r21 * z;
      const pz = r02 * x + r12 * y + r22 * z;
      let u = ((Math.atan2(px, pz) / TWO_PI + 0.5) * MAP_W) | 0;
      let w = ((Math.asin(Math.max(-1, Math.min(1, py))) / Math.PI + 0.5) * MAP_H) | 0;
      if (u >= MAP_W) u = MAP_W - 1;
      if (w >= MAP_H) w = MAP_H - 1;
      const color = map[w * MAP_W + u];
      const l = shade[k], h = spec[k];
      const red = Math.min(255, (color & 0xff) * l + h);
      const green = Math.min(255, ((color >>> 8) & 0xff) * l + h);
      const blue = Math.min(255, ((color >>> 16) & 0xff) * l + h);
      pixels[k] = (0xff000000 | (blue << 16) | (green << 8) | red) >>> 0;
    }
    ctx.putImageData(v.image, 0, 0);
  }

  const apply = () => {
    last = null;
    app.setDiscTexture(0, paint, { size: 96 });
  };

  refresh = () => buildMap();
  buildMap();
  apply();
  // Textures given in a room are cleared when you leave it.
  app.on("roomJoined", apply);

  return () => {
    refresh = null;
    mapToken++;
  };
};
