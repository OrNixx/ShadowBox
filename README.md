# Shadow Box Designer

Interactive desktop app for designing wall-mounted shadow lamps. You design a circular target image, the tool inverse-projects it into the cutout patterns each side wall of the box must have, and exports both **SVG** files (for CNC) and a single **STL** file containing all four walls + a base plate (for 3D printing). The math, the 3D preview, and the cutout/STL outputs all stay in lock-step as you adjust the box dimensions and light position.

![3D geometry view with computed cutouts on each wall](screenshots/01-3d-geometry.png)

## What the app does

- **3D Geometry tab** — see the LED on the inside of the front panel and follow rays through the side cutouts. Drag to orbit, scroll to zoom, or use **LED close-up** to look in from the wall side. **Reset view** returns to the overview.
- **Pattern Designer tab** — top: the target image you design (presets, brush, image upload, SVG upload), the simulated shadow as it would appear on the wall, and the shared box dimension sliders. Below: the four computed wall cutout patterns rendered as live SVG.
- **Math Reference tab** — the projection equations with notation matching the code.

![Target image, simulated shadow, and shared geometry sliders](screenshots/02-input-and-sim.png)

## Inputs

You can build a target pattern from any of:

- **Built-in presets** — sun rays, flower, star ring, text ring.
- **Brush** — click and drag to paint, shift+drag to erase.
- **PNG / JPG upload** — opens a crop modal: pan with drag, zoom with scroll wheel, the inscribed circle defines the kept region. Apply commits a grayscaled, circle-masked result.
- **SVG upload** — same crop flow, with a white background injected so transparent SVG icons render with usable contrast (dark fills become the unlit silhouette).

## Computed cutouts

Each side wall of the box gets its own cutout pattern, computed by inverse-projecting the target image through the light source. The four panels below update live as you draw, change box dimensions, or move the light position.

![Four wall cutout panels rendered as live SVG](screenshots/03-cutouts.png)

## Shared geometry panel

`W`, `H`, `d`, and `Light z%` are shared between both tabs. Box dimensions are in centimeters. LED distances, cutouts and STL dimensions are in millimeters.

Center the LED on the inside of the front panel facing the wall. **Light z** sets the position of the emitting face as a percentage of the depth measured from the wall. For a 60 mm box at 90%, the face sits 54 mm from the wall and 6 mm from the inside of the panel. The second distance includes the LED package, board and any spacer. Match it to your hardware before exporting.

The board and spacer illustrate placement only. The projection uses a point at the center of the emitting face. The assembly preview and STL contain just the five printable panels.

![LED close-up viewed from the wall, with the two mounting distances in millimeters](screenshots/04-led-close-up.png)

## Saving and opening designs

- **Save** writes to the current file (becomes "Save As" if no current file is set).
- **Save As…** prompts for a name and writes to `%APPDATA%\shadowbox-designer\designs\<name>.json`.
- **Open…** lists every saved design with a delete button per row.
- **Reveal folder** opens the data directory in Explorer.

A green "Saved" toast confirms successful writes for 5 seconds.

## Outputs

- **SVG cutouts** — `Export SVGs` from the Pattern Designer tab. One SVG per wall, sized in mm, ready for CNC. Cutouts are traced from the binary mask via [`potrace`](https://www.npmjs.com/package/potrace) — the same algorithm Inkscape uses.
- **3D model STL** — `Download box STL` from the 3D Geometry tab. A single `.stl` file containing five separate solids: `wall-top`, `wall-bot`, `wall-left`, `wall-right`, `base-plate`. PrusaSlicer / Cura recognize them as independent objects on import. Default thickness 2 mm; change it in the Thickness input before clicking download.

The four wall STLs have through-holes for each cutout; the base plate is a solid `W × H × thickness` panel (the front cap of the box). Pieces are laid out side-by-side in the STL so they don't overlap when the slicer first arranges them.

### Glue-free assembly

Enable **Glue-free joints** in **3D Geometry** to export five interlocking parts. Use **Preview assembly** to inspect the actual STL geometry. The regular light preview and CNC SVGs still show the original pattern. Turning joints off restores the plain panels.

Start with 2 mm thickness and 0.15 mm clearance per side. The matching slot is 2.30 mm wide. The supported ranges are 1.2–4 mm thickness and 0–0.35 mm clearance per side. These settings are saved with the design. **Download fit test STL** makes a small, unpatterned five-piece box using the same joint dimensions. Print it flat at 100% with the intended material and slicer profile. Adjust clearance in 0.05 mm steps if the fit is tight or loose.

1. Orient the top and bottom panels with the hook tips and split clips pointing toward the front. The slotted side panels have a shorter margin at the rear.
2. Position each side 3 mm forward of its final position. Pass the hooks through the slots from inside the box.
3. Slide the sides 3 mm toward the mounting wall until the rear edges align.
4. Align the front plate slots with the split clips and press evenly until the shoulders clear the plate. The plate blocks the sides from sliding forward. The preview shows the clips relaxed, without simulating material flex.

The front plate extends 3 mm beyond the nominal box on each edge. The clip tips protrude another 2.4 mm plus clearance past the plate face. Joint mode reserves a minimum 1.2 mm front and rear rim and reinforces the corners and clip roots. Nearby cutouts are trimmed. Slots and clip gaps can let some light through. Check the printed fit before making the full set.

## Math reference

The Math Reference tab inside the app renders the forward / inverse maps and the penumbra estimate with current parameters substituted in. The short version:

```
forward map (right wall):    t = c_z / (c_z - z),   X = (W/2)·t,   Y = u·t
inverse map (right wall):    t = X / (W/2),         z = c_z·(1 - 1/t),   u = Y/t
penumbra blur (any wall):    blur = D · (2X/W − 1)
```

`c_z` is the distance from the projection wall to the LED face. For a fixed position on the wall, the blur estimate depends on the emitting width `D` and box width `W`. Changing the depth moves the corresponding cutout along the side panel.

## Run it

Requires [Node.js](https://nodejs.org/) (LTS, e.g. 20.x).

```bash
npm install
npm test                   # check the exported STL meshes
npm start                  # launch the desktop app
npm run build:win          # produce a Windows installer in dist/
```

The Windows installer registers `%APPDATA%\Shadow Box Designer\designs\` as the data folder. A bundled sample (`zoro.json`) is seeded into that folder on first launch — you can open it from the **Open…** dialog right away.

You can also serve the renderer as a static page in any browser:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

In browser mode, Save / Save As / Open back onto `localStorage` instead of the filesystem, and tracing falls back to [`imagetracerjs`](https://github.com/jankovicsandras/imagetracerjs) loaded from CDN. Useful for quick iteration; not portable between browsers.

## Project layout

Standard Electron split: `electron/` for the Node side, `renderer/` for the browser-side app.

```
shadowbox/
├── package.json            npm scripts + electron-builder config
├── electron/
│   ├── main.cjs            BrowserWindow + IPC handlers (designs, potrace trace)
│   ├── preload.cjs         contextBridge → window.appAPI
│   └── samples/            JSON files seeded into the user data folder on first launch
├── renderer/
│   ├── index.html
│   └── src/
│       ├── projection.js   Pure forward/inverse-map math
│       ├── geometry.js     Three.js 3D scene (box, LED module, ray fan, textured cutouts)
│       ├── designer.js     Target image, brush, presets, image/SVG upload, simulator, wall traces
│       ├── stl_export.js   Binary mask → triangulated strips → closed extrusion → ASCII STL
│       ├── storage.js      Renderer storage (Electron IPC or localStorage fallback)
│       ├── main.js         Tab switching, slider wiring, save/load modals, downloads
│       └── styles.css
└── README.md
```

## Notes on print / CNC

- **STL cutouts** follow the same 320 × 160 mask as the preview. The plain exporter keeps a 0.3 mm rim and separates diagonally touching holes with a small bridge of material. The SVG tracer smooths curves independently, so fine details may differ.
- **Check the slicer preview for loose pieces.** Material surrounded by a cutout (such as the center of an O) is exported as a separate closed shell. To keep it attached, erase a narrow strip across the cutout in the designer. Check that the rim and bridges are wide enough for your printer.
- **SVG export units are mm.** 1 unit in the math = 1 cm; the export scales by 10.
- **Test on scrap first.** The projection math is sensitive to the actual position of the light source. A 2 mm shift of the LED can visibly displace outer features.
