/** Build a closed extrusion directly from each binary cutout mask. */
(function (global) {
  'use strict';

  const RIM = 0.3; // mm of solid material around the cutouts

  // Keep the original pixel scale away from the rim. Compress the outermost
  // pixels instead of clamping them, so distinct vertices stay distinct.
  function axis(value, pixels, length) {
    if (value < 0) return 0;
    if (value > pixels) return length;
    if (length < 4 * RIM) return RIM + value * (length - 2 * RIM) / pixels;
    const pos = value * length / pixels;
    if (pos < 2 * RIM) return RIM + pos / 2;
    if (length - pos < 2 * RIM) return length - RIM - (length - pos) / 2;
    return pos;
  }

  // Marching squares in horizontal strips. Each row is a list of solid runs
  // at pixel centers, including a solid frame half a pixel outside the mask.
  function triangulate(mask, width, height, triangle) {
    const { w, h, grid } = mask;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || grid?.length !== w * h) {
      throw new Error('Invalid wall mask');
    }
    function solid(x, y) {
      return x < 0 || x >= w || y < 0 || y >= h || !grid[(h - 1 - y) * w + x];
    }
    function row(y) {
      const runs = [];
      let start = -0.5;
      for (let x = 0; x <= w; x++) {
        if (solid(x, y) === solid(x - 1, y)) continue;
        if (solid(x, y)) start = x;
        else runs.push([start, x]);
      }
      runs.push([start, w + 0.5]);
      return runs;
    }

    // Move each endpoint to the crossing halfway to the neighboring row.
    // In a checkerboard cell extend BOTH solid runs. This leaves a bridge
    // of material instead of two holes touching along a vertical edge.
    function atSeam(runs, otherY) {
      return runs.map(([l, r]) => {
        if (l >= 0) {
          if (solid(l - 1, otherY)) l -= 0.5;
          else if (!solid(l, otherY)) l += 0.5;
        }
        if (r <= w) {
          if (solid(r, otherY)) r += 0.5;
          else if (!solid(r - 1, otherY)) r -= 0.5;
        }
        return [l, r];
      });
    }
    function point(x, y) {
      return [axis(x, w, width), axis(y, h, height)];
    }

    // Both halves must split their shared edge at the same vertices, even
    // where a hole starts or ends. A run can taper to one point at the seam.
    function strip(runs, y, ends, seamY, splits) {
      let i = 0;
      runs.forEach(([l, r], index) => {
        const a = point(l, y), b = point(r, y);
        const [left, right] = ends[index];
        let c = point(left, seamY);
        if (seamY > y) triangle(a, b, c);
        else triangle(b, a, c);
        while (i < splits.length && splits[i] <= left) i++;
        while (i < splits.length && splits[i] <= right) {
          const d = point(splits[i++], seamY);
          if (seamY > y) triangle(b, d, c);
          else triangle(b, c, d);
          c = d;
        }
      });
    }

    let prev = row(-1), startY = -0.5;
    for (let y = 0; y <= h; y++) {
      const next = row(y);
      if (prev.length === next.length && prev.every(([l, r], i) => l === next[i][0] && r === next[i][1])) {
        continue;
      }
      // Collapse consecutive identical rows into a single band.
      if (startY < y - 0.5) strip(prev, startY, prev, y - 0.5, prev.flat());
      const lower = atSeam(prev, y), upper = atSeam(next, y - 1);
      const splits = [...new Set([...lower.flat(), ...upper.flat()])].sort((a, b) => a - b);
      strip(prev, y - 0.5, lower, y, splits);
      strip(next, y + 0.5, upper, y, splits);
      prev = next;
      startY = y + 0.5;
    }
    if (startY < h + 0.5) strip(prev, startY, prev, h + 0.5, prev.flat());
  }

  function partSTL(name, mask, width, height, thickness, offset) {
    const out = [`solid ${name}\n`];
    const boundary = new Map();
    function vertex([x, y], z) {
      return `      vertex ${+(x + offset).toFixed(6)} ${+y.toFixed(6)} ${z}\n`;
    }
    function facet(normal, a, b, c) {
      out.push(`  facet normal ${normal}\n    outer loop\n${a}${b}${c}    endloop\n  endfacet\n`);
    }
    // Cancel interior edges of the top cap. The remaining directed edges
    // outline the frame, through-holes and any nested islands of material.
    function edge(a, b) {
      if (!boundary.delete(`${b}|${a}`)) boundary.set(`${a}|${b}`, [a, b]);
    }
    function triangle(a, b, c) {
      facet('0 0 1', vertex(a, thickness), vertex(b, thickness), vertex(c, thickness));
      facet('0 0 -1', vertex(c, 0), vertex(b, 0), vertex(a, 0));
      edge(a, b);
      edge(b, c);
      edge(c, a);
    }
    if (mask) {
      triangulate(mask, width, height, triangle);
    } else {
      triangle([0, 0], [width, 0], [width, height]);
      triangle([0, 0], [width, height], [0, height]);
    }
    for (const [a, b] of boundary.values()) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      const normal = `${dy / length} ${-dx / length} 0`;
      facet(normal, vertex(a, 0), vertex(b, 0), vertex(b, thickness));
      facet(normal, vertex(a, 0), vertex(b, thickness), vertex(a, thickness));
    }
    out.push(`endsolid ${name}\n`);
    return out.join('');
  }

  function buildBoxSTL(masks, W, H, d, thicknessMM) {
    if (!masks || !masks.top || !masks.bot || !masks.left || !masks.right) {
      throw new Error('missing wall masks');
    }
    const width = W * 10, height = H * 10, depth = d * 10;
    if (![width, height, depth].every(n => Number.isFinite(n) && n > 2 * RIM) ||
        !Number.isFinite(thicknessMM) || thicknessMM <= 0) {
      throw new Error('Invalid box dimensions or thickness');
    }
    let offset = 0;
    const parts = [];
    function add(name, mask, w, h) {
      parts.push(partSTL(name, mask, w, h, thicknessMM, offset));
      offset += w + 10; // mm between pieces
    }
    add('wall-top', masks.top, width, depth);
    add('wall-bot', masks.bot, width, depth);
    add('wall-left', masks.left, height, depth);
    add('wall-right', masks.right, height, depth);
    add('base-plate', null, width, height);
    return parts.join('');
  }

  global.STLExport = { buildBoxSTL };
})(window);
