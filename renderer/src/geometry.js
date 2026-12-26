/**
 * 3D geometry visualization using Three.js.
 * Renders the box, panel-mounted LED, light rays and assembly steps.
 */

(function (global) {
  'use strict';

  // Illustrative module in mm. The emitting surface is at local z = 0,
  // facing -Z. All other components sit behind it toward the front panel.
  function createLED() {
    const module = new THREE.Group();
    module.name = 'LED module';
    module.scale.setScalar(0.1); // scene units are cm
    const metal = new THREE.MeshPhongMaterial({ color: 0xb9c4cb, shininess: 40 });
    const solderMask = new THREE.MeshPhongMaterial({ color: 0x12665e });
    const copper = new THREE.MeshPhongMaterial({ color: 0xe7aa50 });
    const ceramic = new THREE.MeshPhongMaterial({ color: 0xf6f3e8 });
    const socket = new THREE.MeshBasicMaterial({ color: 0x34404b });
    const emitter = new THREE.MeshBasicMaterial({ color: 0xffed98 });

    function part(geometry, material, x, y, z) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      module.add(mesh);
      return mesh;
    }
    function box(w, h, depth, material, x, y, z) {
      return part(new THREE.BoxGeometry(w, h, depth), material, x, y, z);
    }
    function disc(radius, depth, material, x, y, z, sides = 32) {
      const shape = new THREE.CylinderGeometry(radius, radius, depth, sides);
      shape.rotateX(Math.PI / 2);
      return part(shape, material, x, y, z);
    }

    // The PCB and LED package occupy 3 mm, the smallest available gap
    // at 30 mm depth and 90% Light z. Only the spacer changes length.
    const spacer = box(18, 12, 1, new THREE.MeshPhongMaterial({ color: 0x647384 }), 0, 0, 0);
    spacer.name = 'Panel spacer';
    const board = new THREE.Shape();
    board.moveTo(-8, -7);
    for (const [x, y] of [[8,-7], [10,-5], [10,5], [8,7], [-8,7], [-10,5], [-10,-5]]) {
      board.lineTo(x, y);
    }
    board.closePath();
    function layer(depth, material, z) {
      part(new THREE.ExtrudeGeometry(board, { depth, bevelEnabled: false }), material, 0, 0, z);
    }
    layer(1.3, metal, 1.7);
    layer(0.2, solderMask, 1.5);
    box(5.6, 5.6, 1.2, ceramic, 0, 0, 0.9);
    disc(2.3, 0.25, new THREE.MeshBasicMaterial({ color: 0xef9f27 }), 0, 0, 0.175);
    disc(2, 0.05, emitter, 0, 0, 0.025).name = 'Emitting face';
    for (const sign of [-1, 1]) {
      const x = sign * 7.3;
      disc(1.6, 0.7, metal, x, 0, 1.15);
      disc(0.8, 0.05, socket, x, 0, 0.775, 6);
      const y = sign * 4.9;
      box(3.6, 1.9, 0.1, copper, 0, y, 1.45);
      box(0.8, 1.2, 0.08, copper, 0, sign * 3.4, 1.46);
      box(1.5, 0.26, 0.1, ceramic, 3.2, y, 1.45);
      if (sign > 0) box(0.26, 1.5, 0.1, ceramic, 3.2, y, 1.45);
    }
    const fill = new THREE.DirectionalLight(0xffffff, 0.65);
    fill.position.set(-5, 8, -15);
    fill.target = module;
    module.add(fill);

    function place(cz, depth) {
      module.position.z = cz;
      const length = (depth - cz) * 10 - 3;
      spacer.visible = length > 1e-6;
      spacer.scale.z = Math.max(0, length);
      spacer.position.z = 3 + length / 2;
    }
    return { module, place };
  }

  function init(wrapEl) {
    const W0 = wrapEl.clientWidth;
    const H0 = wrapEl.clientHeight;

    const scene = new THREE.Scene();
    scene.background = null;

    const camera = new THREE.PerspectiveCamera(45, W0 / H0, 0.1, 2000);
    const initialCamPos = new THREE.Vector3(56, 44, 74);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(W0, H0);
    renderer.setPixelRatio(window.devicePixelRatio);
    wrapEl.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const dir = new THREE.DirectionalLight(0xffffff, 0.5);
    dir.position.set(50, 80, 60);
    scene.add(dir);

    const led = createLED();
    scene.add(led.module);
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshLambertMaterial({ color: 0xb4b2a9 })
    );
    const grid = new THREE.GridHelper(200, 20, 0x888780, 0xd3d1c7);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = 0.05;
    wall.add(grid);
    scene.add(wall);

    let assemblyView = null;
    const target = new THREE.Vector3();
    let radius, theta, phi;
    let rays = null;
    let dragging = false;
    let lastX = 0, lastY = 0;

    function updateCam() {
      camera.position.x = target.x + radius * Math.sin(phi) * Math.sin(theta);
      camera.position.y = target.y + radius * Math.cos(phi);
      camera.position.z = target.z + radius * Math.sin(phi) * Math.cos(theta);
      camera.lookAt(target);
      // Reveal the open rear of the box when inspecting it from the wall.
      wall.visible = !assemblyView && camera.position.z > 0;
      if (rays) rays.material.opacity = Math.min(0.6, radius * 0.025);
    }
    resetView();

    renderer.domElement.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      theta -= dx * 0.01;
      phi = Math.max(0.1, Math.min(Math.PI - 0.1, phi - dy * 0.01));
      updateCam();
    });
    renderer.domElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      radius = Math.max(2, Math.min(500, radius * (1 + e.deltaY * 0.001)));
      updateCam();
    }, { passive: false });

    const sceneRoot = new THREE.Group();
    scene.add(sceneRoot);

    let showCutouts = true;

    const sampleCutouts = [
      { u: 0.25, v: 0.55, w: 0.12, h: 0.18 },
      { u: 0.55, v: 0.30, w: 0.18, h: 0.10 },
      { u: 0.40, v: 0.75, w: 0.10, h: 0.10 },
      { u: 0.70, v: 0.60, w: 0.14, h: 0.14 },
    ];

    function clearGroup(g) {
      while (g.children.length) {
        const c = g.children[0];
        g.remove(c);
        if (c.geometry) c.geometry.dispose();
        if (c.material) {
          if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose());
          else c.material.dispose();
        }
      }
    }

    function maskToFaceCanvas(mask, face) {
      const w = mask.w, h = mask.h;
      const transposed = (face === 'left' || face === 'right');
      const cvW = transposed ? h : w;
      const cvH = transposed ? w : h;
      const cv = document.createElement('canvas');
      cv.width = cvW;
      cv.height = cvH;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#7f77dd';
      ctx.fillRect(0, 0, cvW, cvH);
      const img = ctx.getImageData(0, 0, cvW, cvH);
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (!mask.grid[py * w + px]) continue;
          let cx, cy;
          if (transposed) { cx = py; cy = (w - 1) - px; }
          else            { cx = px; cy = py; }
          const i = (cy * cvW + cx) * 4;
          img.data[i + 3] = 0;
        }
      }
      ctx.putImageData(img, 0, 0);
      return cv;
    }

    function buildCutoutWall(face, mask, W, H, d) {
      const tex = new THREE.CanvasTexture(maskToFaceCanvas(mask, face));
      tex.minFilter = THREE.NearestFilter;
      tex.magFilter = THREE.NearestFilter;
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        side: THREE.DoubleSide,
        transparent: true,
        alphaTest: 0.5,
      });
      let geo, mesh;
      if (face === 'top' || face === 'bot') {
        geo = new THREE.PlaneGeometry(W, d);
        mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = Math.PI / 2;
        mesh.position.set(0, face === 'top' ? H / 2 : -H / 2, d / 2);
      } else {
        geo = new THREE.PlaneGeometry(d, H);
        mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.y = Math.PI / 2;
        mesh.position.set(face === 'right' ? W / 2 : -W / 2, 0, d / 2);
      }
      return mesh;
    }

    function maskHitsCutout(mask, exitFace, ex, ey, ez, W, H, d) {
      let pxNorm, pyNorm;
      if (exitFace === 'right' || exitFace === 'left') {
        pxNorm = (ey + H / 2) / H;
      } else {
        pxNorm = (ex + W / 2) / W;
      }
      pyNorm = (d - ez) / d;
      if (pxNorm < 0 || pxNorm >= 1 || pyNorm < 0 || pyNorm >= 1) return false;
      const px = Math.floor(pxNorm * mask.w);
      const py = Math.floor(pyNorm * mask.h);
      return !!mask.grid[py * mask.w + px];
    }

    function showAssembly(parts, W, H, d, thickness, step) {
      clearGroup(sceneRoot);
      rays = null;
      led.module.visible = false;
      if (!assemblyView) {
        assemblyView = { radius, theta, phi };
        theta = 0.55;
        phi = 1.05;
      }
      const size = Math.max(W, H, d);
      if (assemblyView.size !== size) {
        assemblyView.size = size;
        radius = size * 2.8;
      }
      setTarget(W / 2, H / 2, d / 2);
      const t = thickness / 10;
      const spread = step === 0 ? Math.max(1.2, size * 0.16) : 0;
      const slide = step < 2 ? 0.3 : 0;
      const front = step < 3 ? Math.max(1.5, size * 0.35) : 0;
      const positions = [[0,H,0], [0,t,0], [-spread,0,slide], [W-t+spread,0,slide], [0,0,d+front]];
      parts.forEach(({ emit }, i) => {
        // Keep the slide path visible before fitting the front panel.
        if (i === 4 && (step === 1 || step === 2)) return;
        const vertices = [];
        emit((normal, a, b, c) => vertices.push(...a, ...b, ...c));
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        geometry.computeVertexNormals();
        const color = i < 2 ? 0x8174d5 : i < 4 ? 0x309f97 : 0xe9a345;
        const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
        mesh.scale.setScalar(0.1); // STL millimetres to scene centimetres
        if (i < 2) mesh.rotation.x = Math.PI / 2;
        else if (i < 4) mesh.rotation.set(Math.PI / 2, 0, Math.PI / 2, 'ZXY');
        mesh.position.set(...positions[i]);
        sceneRoot.add(mesh);
      });
    }

    function buildScene(W, H, d, cz, rayCount, wallMasks) {
      if (assemblyView) {
        ({ radius, theta, phi } = assemblyView);
        assemblyView = null;
      }
      clearGroup(sceneRoot);
      rays = null;
      led.module.visible = true;
      led.place(cz, d);
      const lightPos = led.module.position;

      const boxMat = new THREE.MeshLambertMaterial({
        color: 0x7f77dd,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      });

      const useMasks = showCutouts && wallMasks
        && wallMasks.top && wallMasks.bot && wallMasks.left && wallMasks.right;

      if (useMasks) {
        ['top', 'bot', 'left', 'right'].forEach((face) => {
          sceneRoot.add(buildCutoutWall(face, wallMasks[face], W, H, d));
        });
      } else {
        const top = new THREE.Mesh(new THREE.PlaneGeometry(W, d), boxMat);
        top.rotation.x = Math.PI / 2;
        top.position.set(0, H / 2, d / 2);
        sceneRoot.add(top);

        const bot = new THREE.Mesh(new THREE.PlaneGeometry(W, d), boxMat);
        bot.rotation.x = Math.PI / 2;
        bot.position.set(0, -H / 2, d / 2);
        sceneRoot.add(bot);

        const left = new THREE.Mesh(new THREE.PlaneGeometry(d, H), boxMat);
        left.rotation.y = Math.PI / 2;
        left.position.set(-W / 2, 0, d / 2);
        sceneRoot.add(left);

        const right = new THREE.Mesh(new THREE.PlaneGeometry(d, H), boxMat);
        right.rotation.y = Math.PI / 2;
        right.position.set(W / 2, 0, d / 2);
        sceneRoot.add(right);
      }

      const front = new THREE.Mesh(
        new THREE.PlaneGeometry(W, H),
        new THREE.MeshLambertMaterial({
          color: 0x534ab7,
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
        })
      );
      front.position.set(0, 0, d);
      sceneRoot.add(front);

      const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, d));
      const edges = new THREE.LineSegments(
        edgeGeo,
        new THREE.LineBasicMaterial({ color: 0x3c3489 })
      );
      edges.position.set(0, 0, d / 2);
      sceneRoot.add(edges);

      if (showCutouts && !useMasks) {
        const cutMat = new THREE.MeshBasicMaterial({ color: 0xfaeeda, side: THREE.DoubleSide });
        const cutEdgeMat = new THREE.LineBasicMaterial({ color: 0xba7517 });

        sampleCutouts.forEach((c) => {
          const cw = c.w * W;
          const ch = c.h * d;
          const x = -W / 2 + c.u * W;
          const z = c.v * d;

          const topGeo = new THREE.PlaneGeometry(cw, ch);
          const topMesh = new THREE.Mesh(topGeo, cutMat);
          topMesh.rotation.x = Math.PI / 2;
          topMesh.position.set(x, H / 2 + 0.05, z);
          sceneRoot.add(topMesh);
          sceneRoot.add(new THREE.LineSegments(new THREE.EdgesGeometry(topGeo), cutEdgeMat).copy(topMesh));

          const botGeo = new THREE.PlaneGeometry(cw, ch);
          const botMesh = new THREE.Mesh(botGeo, cutMat);
          botMesh.rotation.x = Math.PI / 2;
          botMesh.position.set(x, -H / 2 - 0.05, z);
          sceneRoot.add(botMesh);
        });

        sampleCutouts.forEach((c) => {
          const cw = c.w * H;
          const ch = c.h * d;
          const y = -H / 2 + c.u * H;
          const z = c.v * d;

          const rightGeo = new THREE.PlaneGeometry(cw, ch);
          const rightMesh = new THREE.Mesh(rightGeo, cutMat);
          rightMesh.rotation.set(0, Math.PI / 2, 0);
          rightMesh.position.set(W / 2 + 0.05, y, z);
          sceneRoot.add(rightMesh);

          const leftMesh = new THREE.Mesh(rightGeo.clone(), cutMat);
          leftMesh.rotation.set(0, Math.PI / 2, 0);
          leftMesh.position.set(-W / 2 - 0.05, y, z);
          sceneRoot.add(leftMesh);
        });
      }

      if (rayCount > 0) {
        const rayPts = [];

        for (let i = 0; i < rayCount; i++) {
          for (let j = 0; j < rayCount / 2; j++) {
            const az = (i / rayCount) * Math.PI * 2;
            const el = (j / (rayCount / 2)) * Math.PI - Math.PI / 2;
            const dx = Math.cos(el) * Math.cos(az);
            const dy = Math.sin(el);
            const dz = Math.cos(el) * Math.sin(az);
            const dirV = new THREE.Vector3(dx, dy, dz).normalize();

            // The LED emits toward the projection wall only.
            if (dirV.z >= -1e-6) continue;
            const tWall = -lightPos.z / dirV.z;
            const wx = lightPos.x + tWall * dirV.x;
            const wy = lightPos.y + tWall * dirV.y;
            if (Math.abs(wx) > 100 || Math.abs(wy) > 100) continue;

            let tExit = tWall, exitFace = null;
            if (dirV.x > 0) { const t = ( W / 2 - lightPos.x) / dirV.x; if (t > 0 && t < tExit) { tExit = t; exitFace = 'right'; } }
            if (dirV.x < 0) { const t = (-W / 2 - lightPos.x) / dirV.x; if (t > 0 && t < tExit) { tExit = t; exitFace = 'left'; } }
            if (dirV.y > 0) { const t = ( H / 2 - lightPos.y) / dirV.y; if (t > 0 && t < tExit) { tExit = t; exitFace = 'top'; } }
            if (dirV.y < 0) { const t = (-H / 2 - lightPos.y) / dirV.y; if (t > 0 && t < tExit) { tExit = t; exitFace = 'bot'; } }

            let throughCutout = false;
            if (showCutouts && exitFace) {
              const ex = lightPos.x + tExit * dirV.x;
              const ey = lightPos.y + tExit * dirV.y;
              const ez = lightPos.z + tExit * dirV.z;
              if (useMasks) {
                throughCutout = maskHitsCutout(wallMasks[exitFace], exitFace, ex, ey, ez, W, H, d);
              } else {
                let u, v;
                if (exitFace === 'right' || exitFace === 'left') { u = (ey + H / 2) / H; v = ez / d; }
                else if (exitFace === 'top' || exitFace === 'bot') { u = (ex + W / 2) / W; v = ez / d; }
                for (const c of sampleCutouts) {
                  if (u >= c.u - c.w / 2 && u <= c.u + c.w / 2 && v >= c.v - c.h / 2 && v <= c.v + c.h / 2) {
                    throughCutout = true;
                    break;
                  }
                }
              }
            }

            if (throughCutout) {
              rayPts.push(lightPos.x, lightPos.y, lightPos.z, wx, wy, 0.1);
            }
          }
        }

        if (rayPts.length) {
          const rayGeo = new THREE.BufferGeometry();
          rayGeo.setAttribute('position', new THREE.Float32BufferAttribute(rayPts, 3));
          rays = new THREE.LineSegments(
            rayGeo,
            new THREE.LineBasicMaterial({ color: 0xef9f27, transparent: true, depthWrite: false })
          );
          sceneRoot.add(rays);
        }
      }

      const axes = new THREE.AxesHelper(8);
      axes.position.set(-W / 2 - 6, -H / 2 - 6, 0);
      sceneRoot.add(axes);
      setTarget(0, 0, cz);
    }

    function setShowCutouts(v) { showCutouts = v; }
    function viewLED() {
      radius = 4;
      theta = Math.PI - 0.83;
      phi = 1.18;
      updateCam();
    }
    function resetView() {
      radius = initialCamPos.length();
      theta = Math.atan2(initialCamPos.x, initialCamPos.z);
      phi = Math.acos(initialCamPos.y / radius);
      updateCam();
    }
    function setTarget(x, y, z) { target.set(x, y, z); updateCam(); }

    function loop() {
      requestAnimationFrame(loop);
      renderer.render(scene, camera);
    }
    loop();

    const ro = new ResizeObserver(() => {
      const w = wrapEl.clientWidth;
      const h = wrapEl.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(wrapEl);

    return {
      buildScene,
      showAssembly,
      setShowCutouts,
      viewLED,
      resetView,
      isCutoutsVisible: () => showCutouts,
    };
  }

  global.Geometry = { init };
})(window);
