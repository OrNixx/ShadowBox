/** Build a closed extrusion directly from each binary cutout mask. */
(function (global) {
  'use strict';

  const round = x => Math.round(x * 1e6) / 1e6;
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
  function maskBands(mask, width, height, reserved) {
    const { w, h, grid } = mask;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || grid?.length !== w * h) {
      throw new Error('Invalid wall mask');
    }
    // Reserve every pixel touching the hardware, including its half-cell
    // contour. Keep the designer's mask untouched for plain STL and SVG.
    const data = reserved.length ? grid.slice() : grid;
    for (const [l, r, bottom, top] of reserved) {
      const start = Math.max(0, Math.floor(l * w / width));
      const end = Math.min(w, Math.ceil(r * w / width));
      for (let y = Math.floor(bottom * h / height); y < Math.ceil(top * h / height); y++) {
        const i = (h - 1 - y) * w;
        data.fill(0, i + start, i + end);
      }
    }
    function solid(x, y) {
      return x < 0 || x >= w || y < 0 || y >= h || !data[(h - 1 - y) * w + x];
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
    // Save the openings as trapezoids. Mechanical features will add strips at
    // exact millimetre positions, independently of the mask resolution.
    const bands = [];
    function strip(runs, y, ends, seamY) {
      if (y > seamY) return strip(ends, seamY, runs, y);
      const holes = [];
      for (let i = 1; i < runs.length; i++) {
        holes.push([axis(runs[i - 1][1], w, width), axis(runs[i][0], w, width),
                    axis(ends[i - 1][1], w, width), axis(ends[i][0], w, width)]);
      }
      bands.push({ bottom: round(axis(y, h, height)), top: round(axis(seamY, h, height)), holes });
    }

    let prev = row(-1), startY = -0.5;
    for (let y = 0; y <= h; y++) {
      const next = row(y);
      if (prev.length === next.length && prev.every(([l, r], i) => l === next[i][0] && r === next[i][1])) {
        continue;
      }
      if (startY < y - 0.5) strip(prev, startY, prev, y - 0.5);
      strip(prev, y - 0.5, atSeam(prev, y), y);
      strip(next, y + 0.5, atSeam(next, y - 1), y);
      prev = next;
      startY = y + 0.5;
    }
    if (startY < h + 0.5) strip(prev, startY, prev, h + 0.5);
    return bands;
  }

  // Split both banks of every horizontal seam at the same vertices. A
  // trapezoid can taper to a single vertex at either end of a cutout.
  function triangulate(panel, mask, triangle) {
    const { width, height, features, reserved } = panel;
    const bands = mask ? maskBands(mask, width, height, reserved) : [];
    const levels = [...new Set([...bands, ...features].flatMap(b => [b.bottom, b.top]))]
      .sort((a, b) => a - b);
    let bandIndex = 0;

    function section(y0, y1) {
      const edges = [];
      function add(bottom, top, [l, r, L, R]) {
        function at(x, X, y) { return round(x + (X - x) * ((y - bottom) / (top - bottom))); }
        edges.push([at(l, L, y0), at(l, L, y1)], [at(r, R, y0), at(r, R, y1)]);
      }
      for (const f of features) {
        if (f.bottom <= y0 && f.top >= y1) add(f.bottom, f.top, f.span);
      }
      while (bands[bandIndex]?.top <= y0) bandIndex++;
      const band = bands[bandIndex];
      if (band && band.bottom <= y0) {
        for (const hole of band.holes) add(band.bottom, band.top, hole);
      }
      // Even-odd fill. Added tabs only touch the outside of the wall.
      // Slots and light openings are disjoint and strictly inside it.
      edges.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
      return edges;
    }

    function splits(below, above) {
      return [...new Set([...below.map(e => e[1]), ...above.map(e => e[0])])].sort((a, b) => a - b);
    }
    let edges = section(levels[0], levels[1]);
    let lower = splits([], edges);
    for (let i = 1; i < levels.length; i++) {
      const y0 = levels[i - 1], y1 = levels[i];
      const next = i + 1 < levels.length ? section(y1, levels[i + 1]) : [];
      const upper = splits(edges, next);
      let lo = 0, hi = 0;
      for (let j = 0; j < edges.length; j += 2) {
        const [l, L] = edges[j], [r, R] = edges[j + 1];
        if (r <= l && R <= L) continue;
        while (lower[lo] < l) lo++;
        while (upper[hi] < L) hi++;
        while (lower[lo] < r) {
          triangle([lower[lo], y0], [lower[lo + 1], y0], [L, y1]);
          lo++;
        }
        while (upper[hi] < R) {
          triangle([r, y0], [upper[hi + 1], y1], [upper[hi], y1]);
          hi++;
        }
      }
      lower = upper;
      edges = next;
    }
  }

  function sheet(width, height) {
    const features = [], reserved = [];
    function rect(left, right, bottom, top, L = left, R = right) {
      features.push({ bottom: round(bottom), top: round(top), span: [left, right, L, R] });
    }
    return { width, height, features, reserved, rect };
  }

  // Local coordinates match the assembled box. On all walls y runs from
  // the mounting surface to the cap. The two sides slide 3 mm toward y=0.
  function lockingPanels(W, H, D, t, gap) {
    if (t < 1.2 || t > 4 || !Number.isFinite(gap) || gap < 0 || gap > 0.35) {
      throw new Error('Slide locks need 1.2–4 mm thickness and 0–0.35 mm clearance per side.');
    }
    if (W < 36 || H < 26 || D < 20) throw new Error('Box too small for slide locks');
    const horizontal = sheet(W, D), side = sheet(H, D), cap = sheet(W, H);
    const lip = 3, slide = 3, hook = 2.4, neck = 5;
    horizontal.rect(t, W - t, 0, D);
    side.rect(-lip, H + lip, 0, D);
    cap.rect(-lip, W + lip, -lip, H + lip);

    // Keep a continuous load-bearing rail between the light pattern and
    // the corner hardware. Clip the pattern locally without rescaling it.
    for (const p of [horizontal, side]) {
      const guard = t + gap + 1.6;
      p.reserved.push([0, guard, 0, D], [p.width - guard, p.width, 0, D],
                      [0, p.width, 0, 1.2], [0, p.width, D - 1.2, D]);
    }

    const count = D < 30 ? 1 : Math.max(2, Math.ceil(D / 40));
    for (let i = 0; i < count; i++) {
      const a = (i + 0.5) * D / count - neck / 2, b = a + neck;
      horizontal.rect(-gap - hook, t, a, b);
      horizontal.rect(-gap - hook, -gap, b, b + slide);
      horizontal.rect(W - t, W + gap + hook, a, b);
      horizontal.rect(W + gap, W + gap + hook, b, b + slide);
      side.rect(-gap, t + gap, a - slide - gap, b + gap);
      side.rect(H - t - gap, H + gap, a - slide - gap, b + gap);
    }

    // Opposed, in-plane cantilevers. The tapered noses squeeze together
    // through the cap, then the square shoulders retain it behind the lip.
    const clips = W < 60 ? 1 : Math.max(2, Math.ceil(W / 90));
    const half = 2.6, split = 1.2, barb = 0.65;
    const shoulder = D + t + gap, bevel = shoulder + 0.8;
    for (let i = 0; i < clips; i++) {
      const x = (i + 0.5) * W / clips;
      horizontal.reserved.push([x - 5.2, x + 5.2, D - 10.6, D]);
      horizontal.rect(x - split, x + split, D - 9, D);
      for (const sign of [-1, 1]) {
        function arm(l, r, y, Y, L = l, R = r) {
          if (sign > 0) horizontal.rect(x + l, x + r, y, Y, x + L, x + R);
          else horizontal.rect(x - r, x - l, y, Y, x - R, x - L);
        }
        arm(half, half + 1, D - 9, D);
        arm(split, half, D, shoulder);
        arm(split, half + barb, shoulder, bevel);
        arm(split, half + barb, bevel, bevel + 1.6, split, half - 0.4);
      }
      cap.rect(x - half - gap, x + half + gap, -gap, t + gap);
      cap.rect(x - half - gap, x + half + gap, H - t - gap, H + gap);
    }
    return [horizontal, horizontal, side, side, cap];
  }

  // The assembly preview and STL writer consume the same oriented triangles.
  function extrude(panel, mask, thickness, facet) {
    const boundary = new Map();
    function vertex([x, y], z) { return [x, y, z]; }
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
    triangulate(panel, mask, triangle);
    for (const [a, b] of boundary.values()) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      const normal = `${dy / length} ${-dx / length} 0`;
      facet(normal, vertex(a, 0), vertex(b, 0), vertex(b, thickness));
      facet(normal, vertex(a, 0), vertex(b, thickness), vertex(a, thickness));
    }
  }

  function boxParts(masks, W, H, d, thicknessMM, clearance) {
    if (!masks || !masks.top || !masks.bot || !masks.left || !masks.right) {
      throw new Error('missing wall masks');
    }
    const width = W * 10, height = H * 10, depth = d * 10;
    if (![width, height, depth].every(n => Number.isFinite(n) && n > 2 * RIM) ||
        !Number.isFinite(thicknessMM) || thicknessMM <= 0) {
      throw new Error('Invalid box dimensions or thickness');
    }
    const panels = clearance == null
      ? [[width, depth], [width, depth], [height, depth], [height, depth], [width, height]].map(([w, h]) => {
          const p = sheet(w, h);
          p.rect(0, w, 0, h);
          return p;
        })
      : lockingPanels(width, height, depth, thicknessMM, clearance);
    return ['top', 'bot', 'left', 'right', 'base'].map((face, i) => ({
      name: i === 4 ? 'base-plate' : 'wall-' + face,
      panel: panels[i],
      emit: facet => extrude(panels[i], i === 4 ? null : masks[face], thicknessMM, facet),
    }));
  }

  function layoutSTL(parts, columns) {
    let offset = 0, rowY = 0, rowHeight = 0;
    return parts.map(({ name, panel, emit }, i) => {
      if (i && i % columns === 0) {
        rowY += rowHeight + 10;
        offset = rowHeight = 0;
      }
      const xs = panel.features.flatMap(f => f.span);
      const minX = Math.min(...xs), minY = Math.min(...panel.features.map(f => f.bottom));
      rowHeight = Math.max(rowHeight, ...panel.features.map(f => f.top - minY));
      const out = [`solid ${name}\n`];
      function vertex([x, y, z]) {
        return `      vertex ${round(x - minX + offset)} ${round(y - minY + rowY)} ${z}\n`;
      }
      emit((normal, a, b, c) => {
        out.push(`  facet normal ${normal}\n    outer loop\n${vertex(a)}${vertex(b)}${vertex(c)}    endloop\n  endfacet\n`);
      });
      out.push(`endsolid ${name}\n`);
      offset += Math.max(...xs) - minX + 10;
      return out.join('');
    }).join('');
  }

  function buildBoxSTL(masks, W, H, d, thicknessMM, clearance = null) {
    return layoutSTL(boxParts(masks, W, H, d, thicknessMM, clearance), 5);
  }

  function buildFitTestSTL(thickness, clearance = 0.15) {
    const blank = { w: 1, h: 1, grid: new Uint8Array(1) };
    const masks = { top: blank, bot: blank, left: blank, right: blank };
    return layoutSTL(boxParts(masks, 4, 3, 2.2, thickness, clearance), 2);
  }

  global.STLExport = { buildBoxSTL, buildFitTestSTL, boxParts };
})(window);
