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
  return parseSTL(window.STLExport.buildBoxSTL({ top, bot, left, right }, 12, 9, 6, 2.5));
}

function parseSTL(stl) {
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

test('slide locks survive edge-to-edge patterns without modifying the mask', () => {
  const full = { w: 320, h: 160, grid: new Uint8Array(320 * 160).fill(1) };
  const walls = { top: full, bot: full, left: full, right: full };
  for (const [t, gap] of [[1.2, 0.35], [2, 0.15], [4, 0]]) {
    const stl = window.STLExport.buildBoxSTL(walls, 12, 9, 3, t, gap);
    const parts = Object.values(parseSTL(stl));
    assert.equal(parts.length, 5);
    let offset = 0;
    for (const [i, faces] of parts.entries()) {
      checkMesh(faces);
      const points = faces.flat();
      const width = i < 2 ? 120 + 2 * (gap + 2.4) : i < 4 ? 96 : 126;
      const height = i < 2 ? 30 + t + gap + 2.4 : i < 4 ? 30 : 96;
      for (const [axis, min, max] of [[0, offset, offset + width], [1, 0, height], [2, 0, t]]) {
        const values = points.map(p => p[axis]);
        assert.ok(Math.abs(Math.min(...values) - min) < 0.0001);
        assert.ok(Math.abs(Math.max(...values) - max) < 0.0001);
      }
      offset += width + 10;
    }
  }
  assert.ok(full.grid.every(v => v === 1));
});

test('the fit test has matching hook travel, slot clearances and snap shoulders', () => {
  const t = 2, gap = 0.15;
  const parts = Object.values(parseSTL(window.STLExport.buildFitTestSTL(t, gap)));
  assert.equal(parts.length, 5);
  parts.forEach(checkMesh);
  // Undo the print layout and probe the top surface of each panel.
  function material(index, originX, originY) {
    const faces = parts[index];
    const x0 = Math.min(...faces.flat().map(p => p[0])) - originX;
    const y0 = Math.min(...faces.flat().map(p => p[1])) - originY;
    return (x, y) => faces.some(face => face.every(([ax, ay, z], j) => {
      const [bx, by] = face[(j + 1) % 3];
      return z === t && (bx - ax) * (y + y0 - ay) >= (by - ay) * (x + x0 - ax);
    }));
  }
  const top = material(0, -2.4 - gap, 0);
  const side = material(2, -3, 0);
  const cap = material(4, -3, -3);
  // The head passes through the shifted slot, then catches the outside rail.
  for (const x of [-1, 41]) {
    assert.ok(top(x, 15));
    assert.ok(!top(x < 0 ? 1 : 39, 15));
    for (const y of [1, 29]) {
      assert.ok(!side(y, 15 - 3));
      assert.ok(side(y, 15));
      assert.ok(!side(y, 11));
    }
  }
  for (const y of [1, 29]) {
    assert.ok(!cap(22.7, y));
    assert.ok(cap(22.8, y));
  }
  assert.ok(!top(20, 22)); // spring gap
  assert.ok(top(22, 23)); // shaft in slot
  assert.ok(!top(23, 23));
  assert.ok(top(23, 24.5)); // shoulder beyond cap
  assert.ok(!top(23, 26.4)); // tapered lead-in
});

test('invalid joint settings cannot silently produce unretained parts', () => {
  for (const [t, gap] of [[1, 0.15], [4.1, 0.15], [2, -0.05], [2, 0.4]]) {
    assert.throws(() => window.STLExport.buildFitTestSTL(t, gap), /Slide locks/);
  }
});
