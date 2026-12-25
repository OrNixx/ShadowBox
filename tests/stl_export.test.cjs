const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../renderer/src/stl_export.js'), 'utf8'), { window });

function mask(...rows) {
  return { w: rows[0].length, h: rows.length, grid: Uint8Array.from(rows.join(''), Number) };
}

const blank = mask('0');

function exportBox(top, bot = blank, left = blank, right = blank) {
  const stl = window.STLExport.buildBoxSTL({ top, bot, left, right }, 12, 9, 6, 2.5);
  const parts = {};
  for (const [, name, body] of stl.matchAll(/^solid (.+)\n([\s\S]*?)^endsolid \1$/gm)) {
    // Check the serialized positions at the precision used by STL readers.
    const vertices = Array.from(body.matchAll(/vertex (.+)/g),
      m => m[1].split(' ').map(Number).map(Math.fround));
    parts[name] = [];
    for (let i = 0; i < vertices.length; i += 3) parts[name].push(vertices.slice(i, i + 3));
  }
  return parts;
}

function checkMesh(faces) {
  assert.ok(faces.length > 0);
  const edges = new Map();
  let volume = 0;
  for (const [a, b, c] of faces) {
    const u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
    const normal = [u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]];
    assert.ok(Math.hypot(...normal) > 0, 'degenerate triangle');
    volume += a[2] * normal[2] / 2; // top area times thickness, signed by winding
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = `${p}|${q}`;
      assert.ok(!edges.has(key), 'duplicate directed edge');
      edges.set(key, `${q}|${p}`);
    }
  }
  for (const reverse of edges.values()) assert.ok(edges.has(reverse), 'open edge');
  assert.ok(volume > 0, 'inverted mesh');
  return volume;
}

test('solid walls and base keep their dimensions, order, spacing and winding', () => {
  const parts = exportBox(blank);
  assert.deepEqual(Object.keys(parts), ['wall-top', 'wall-bot', 'wall-left', 'wall-right', 'base-plate']);
  let offset = 0;
  for (const [name, faces] of Object.entries(parts)) {
    const width = ['wall-left', 'wall-right'].includes(name) ? 90 : 120;
    const height = name === 'base-plate' ? 90 : 60;
    assert.equal(checkMesh(faces), width * height * 2.5);
    const points = faces.flat();
    for (const [i, min, max] of [[0, offset, offset + width], [1, 0, height], [2, 0, 2.5]]) {
      const values = points.map(p => p[i]);
      assert.equal(Math.min(...values), min);
      assert.equal(Math.max(...values), max);
    }
    offset += width + 10;
  }
});

test('all 512 three-by-three patterns preserve cutouts, islands and Y orientation', () => {
  for (let bits = 0; bits < 512; bits++) {
    const top = mask(...bits.toString(2).padStart(9, '0').match(/.../g));
    const faces = exportBox(top)['wall-top'];
    checkMesh(faces);
    const cap = faces.filter(face => face.every(p => p[2] === 2.5));
    top.grid.forEach((cut, i) => {
      const x = (i % 3 + 0.5) * 40, y = (2.5 - Math.floor(i / 3)) * 20;
      const covered = cap.some(face => face.every(([ax, ay], j) => {
        const [bx, by] = face[(j + 1) % 3];
        return (bx - ax) * (y - ay) >= (by - ay) * (x - ax);
      }));
      assert.equal(covered, !cut, `pattern ${bits}, pixel ${i}`);
    });
  }
});

test('cutouts touching all edges retain a 0.3 mm rim at designer resolution', () => {
  const full = { w: 320, h: 160, grid: new Uint8Array(320 * 160).fill(1) };
  const walls = exportBox(full, full, full, full);
  for (const [name, faces] of Object.entries(walls)) {
    checkMesh(faces);
    if (name === 'base-plate') continue;
    const xs = [...new Set(faces.flat().map(p => p[0]))].sort((a, b) => a - b);
    const ys = [...new Set(faces.flat().map(p => p[1]))].sort((a, b) => a - b);
    for (const coords of [xs, ys]) {
      assert.ok(Math.abs(coords[1] - coords[0] - 0.3) < 0.0001);
      assert.ok(Math.abs(coords.at(-1) - coords.at(-2) - 0.3) < 0.0001);
    }
  }
});
