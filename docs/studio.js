import {
  AmbientLight, BoxGeometry, DirectionalLight, EdgesGeometry, ExtrudeGeometry, Group,
  HemisphereLight, LineBasicMaterial, LineSegments, MathUtils, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene, Shape,
  TorusGeometry, WebGLRenderer,
} from "./vendor/three-0.162.0.module.min.js";
import { keyTexture, workspaceTexture } from "./studio-textures.js";

const palette = {
  shell: 0x2e2440,
  bezel: 0x131018,
  purple: 0xb59ce7,
  pink: 0xffc5e7,
  yellow: 0xffdf31,
  cream: 0xfff5e7,
};

const views = {
  editor: { caption: "Block editor • Example workspace", yaw: -0.21, pitch: -0.09, spread: 0 },
  search: { caption: "Quick search • Example workspace", yaw: 0.18, pitch: -0.07, spread: 0.55 },
  themes: { caption: "Theme settings • Example workspace", yaw: -0.15, pitch: -0.16, spread: 1 },
};

const matte = (color) => new MeshStandardMaterial({ color, roughness: 0.53, metalness: 0.12 });

function roundedShape(width, height, radius) {
  const x = -width / 2;
  const y = -height / 2;
  const right = x + width;
  const top = y + height;
  const shape = new Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(right - radius, y);
  shape.quadraticCurveTo(right, y, right, y + radius);
  shape.lineTo(right, top - radius);
  shape.quadraticCurveTo(right, top, right - radius, top);
  shape.lineTo(x + radius, top);
  shape.quadraticCurveTo(x, top, x, top - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

function slab(width, height, depth, radius, material, bevel = 0.055) {
  const geometry = new ExtrudeGeometry(roundedShape(width, height, radius), {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 3, curveSegments: 8, steps: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  return new Mesh(geometry, material);
}

function place(object, x, y, z, rx = 0, ry = 0, rz = 0) {
  object.position.set(x, y, z);
  object.rotation.set(rx, ry, rz);
  return object;
}

function texturedPlane(width, height, texture, transparent = false) {
  return new Mesh(
    new PlaneGeometry(width, height),
    new MeshBasicMaterial({ map: texture, toneMapped: false, transparent }),
  );
}

function keycap(label, detail, color, width, height, depth) {
  const key = new Group();
  key.add(slab(width, height, depth, 0.18, matte(color), 0.075));
  const face = texturedPlane(width * 0.9, height * 0.9, keyTexture(label, detail), true);
  key.add(place(face, 0, 0, depth / 2 + 0.076));
  return key;
}

function makeStage() {
  const scene = new Scene();
  scene.add(new HemisphereLight(0xfff5f2, 0x756395, 2.15));
  scene.add(new AmbientLight(0xf9e9ff, 0.21));
  const key = new DirectionalLight(0xfff4df, 2.55);
  scene.add(place(key, -5, 7, 9));
  const rim = new DirectionalLight(0xe4d3ff, 2.1);
  scene.add(place(rim, 6, 0, -5));

  const group = new Group();
  scene.add(group);

  const ring = new Mesh(new TorusGeometry(3.94, 0.015, 4, 100), new MeshBasicMaterial({
    color: 0x6b4d97, transparent: true, opacity: 0.36,
  }));
  ring.scale.set(1.33, 0.78, 1);
  group.add(place(ring, 0.12, -0.09, -1.95, 0, 0, -0.28));

  const back = new Group();
  back.add(slab(7.3, 4.35, 0.21, 0.26, matte(palette.purple)));
  const pinkEdge = matte(0xf8d9ff);
  for (const x of [-3.16, 3.16]) {
    back.add(place(slab(0.21, 3.65, 0.02, 0.10, pinkEdge, 0.015), x, 0, 0.13));
  }
  group.add(place(back, 0.91, 0.39, -1.98, 0.07, -0.17, -0.14));

  const sheet = new Group();
  sheet.add(slab(6.85, 4.15, 0.14, 0.18, matte(palette.yellow)));
  const ruled = matte(0xc89807);
  for (let index = 0; index < 9; index++) {
    const line = slab(5.7, 0.018, 0.008, 0.007, ruled, 0.005);
    sheet.add(place(line, -0.02, 1.40 - index * 0.34, 0.13));
  }
  group.add(place(sheet, -0.91, 0.65, -1.18, -0.09, 0.08, 0.13));

  const screen = new Group();
  screen.add(slab(8.35, 5.10, 0.36, 0.22, matte(palette.shell), 0.105));
  screen.add(place(slab(8.22, 4.99, 0.04, 0.19, matte(palette.bezel), 0.048), 0, 0, 0.27));
  const texture = workspaceTexture("editor");
  const display = texturedPlane(7.95, 4.77, texture);
  screen.add(place(display, 0, 0, 0.344));

  const portMaterial = matte(0x716183);
  for (let index = 0; index < 7; index++) {
    screen.add(place(new Mesh(new BoxGeometry(0.048, 0.022, 0.084), portMaterial), -3.32 + 0.112 * index, -2.649, 0.03));
  }
  group.add(place(screen, 0, 0.04, 0.52, views.editor.pitch, views.editor.yaw, 0.045));

  const shortcut = keycap("⌘ K", "SEARCH", palette.yellow, 2.02, 1.68, 0.33);
  group.add(place(shortcut, 4.38, -1.70, 2.23, -0.21, -0.18, 0.15));
  const slash = keycap("/", "BLOCKS", palette.pink, 1.45, 1.42, 0.24);
  group.add(place(slash, -4.27, -1.58, 1.25, -0.19, 0.24, -0.18));

  const cubeShape = new BoxGeometry(0.42, 0.42, 0.42);
  const cube = new Mesh(cubeShape, matte(palette.cream));
  cube.add(new LineSegments(new EdgesGeometry(cubeShape), new LineBasicMaterial({ color: 0x896eae, transparent: true, opacity: 0.55 })));
  group.add(place(cube, 4.85, 2.47, -0.05, 0.54, 0.62, -0.23));

  return { scene, group, screen, display, shortcut, slash, sheet, back, textures: { editor: texture } };
}

export function mountStudio(viewport) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) return;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  canvas.className = "studio-canvas";
  canvas.setAttribute("aria-hidden", "true");

  const camera = new OrthographicCamera(-6, 6, 4, -4, 0.1, 40);
  camera.position.set(0.18, 0.55, 15);
  camera.lookAt(0, 0.18, 0);

  const { scene, group, screen, display, shortcut, slash, sheet, back, textures } = makeStage();
  const controls = document.querySelector("#studio-controls");
  const instructions = document.querySelector("#studio-instructions");
  const caption = document.querySelector("#studio-caption");
  const viewButtons = [...controls.querySelectorAll("[data-studio-view]")];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const hover = { x: 0, y: 0 };
  const orbit = { x: 0, y: 0 };
  const current = { x: 0, y: 0, yaw: views.editor.yaw, pitch: views.editor.pitch, spread: 0 };
  let selected = "editor";
  let frame = 0;
  let lastTime = 0;
  let pointer = null;
  let active = true;
  let inView = true;

  function render(time) {
    frame = 0;
    if (!active || !inView) return;
    const view = views[selected];
    const targets = {
      x: orbit.x + hover.y,
      y: orbit.y + hover.x,
      yaw: view.yaw,
      pitch: view.pitch,
      spread: view.spread,
    };
    const step = reduceMotion.matches ? 1 : 1 - Math.exp(-Math.min(time - lastTime || 16, 50) / 79);
    let settling = false;
    for (const key of Object.keys(current)) {
      const distance = targets[key] - current[key];
      current[key] += Math.abs(distance) < 0.001 ? distance : distance * step;
      settling ||= Math.abs(distance) >= 0.001;
    }
    lastTime = time;

    group.rotation.set(current.x, current.y, 0);
    camera.zoom = 1 - Math.abs(current.y) * 0.15;
    camera.updateProjectionMatrix();
    screen.rotation.x = current.pitch;
    screen.rotation.y = current.yaw;
    sheet.position.x = -0.91 - current.spread * 0.45;
    sheet.position.y = 0.65 + current.spread * 0.44;
    back.position.x = 0.91 + current.spread * 0.48;
    back.position.y = 0.39 + current.spread * 0.33;
    shortcut.rotation.z = 0.15 + current.spread * 0.12;
    slash.rotation.z = -0.18 - current.spread * 0.11;
    renderer.render(scene, camera);

    if (settling && !reduceMotion.matches) schedule();
  }

  function schedule() {
    if (!frame && active && inView) frame = requestAnimationFrame(render);
  }

  function resize() {
    const { width, height } = viewport.getBoundingClientRect();
    if (!width || !height) return;
    const halfWidth = Math.max(5.85, width / height * 3.48);
    const halfHeight = halfWidth * height / width;
    Object.assign(camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, width < 550 ? 1.45 : 1.8));
    renderer.setSize(width, height, false);
  }

  function resetHover() {
    hover.x = 0;
    hover.y = 0;
  }

  function chooseView(view) {
    if (view === selected) return;
    selected = view;
    textures[view] ??= workspaceTexture(view);
    display.material.map = textures[view];
    caption.textContent = views[view].caption;
    for (const button of viewButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.studioView === view));
    }
    schedule();
  }

  function rotate(amount) {
    resetHover();
    if (amount === 0) {
      orbit.x = 0;
      orbit.y = 0;
    } else {
      orbit.y = MathUtils.clamp(orbit.y + amount * 0.17, -0.60, 0.60);
    }
    schedule();
  }

  function move(event) {
    if (pointer?.id === event.pointerId) {
      orbit.y = MathUtils.clamp(pointer.yaw + (event.clientX - pointer.x) * 0.007, -0.60, 0.60);
      orbit.x = MathUtils.clamp(pointer.pitch + (event.clientY - pointer.y) * 0.006, -0.27, 0.27);
    } else if (event.pointerType === "mouse" && !reduceMotion.matches) {
      const box = viewport.getBoundingClientRect();
      hover.x = ((event.clientX - box.left) / box.width - 0.5) * 0.16;
      hover.y = ((event.clientY - box.top) / box.height - 0.5) * 0.09;
    }
    schedule();
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    resetHover();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: orbit.y, pitch: orbit.x };
    canvas.setPointerCapture(event.pointerId);
    viewport.classList.add("is-dragging");
  });
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("lostpointercapture", () => {
    pointer = null;
    viewport.classList.remove("is-dragging");
  });
  canvas.addEventListener("pointerleave", () => {
    resetHover();
    schedule();
  });

  for (const button of viewButtons) {
    button.addEventListener("click", () => chooseView(button.dataset.studioView));
  }
  for (const button of controls.querySelectorAll("[data-orbit]")) {
    button.addEventListener("click", () => rotate(Number(button.dataset.orbit)));
  }

  canvas.addEventListener("webglcontextlost", () => {
    active = false;
    cancelAnimationFrame(frame);
    frame = 0;
    viewport.classList.remove("has-studio", "is-dragging");
    controls.hidden = true;
    instructions.hidden = true;
    caption.textContent = views.editor.caption;
    sizeObserver.disconnect();
    visibilityObserver.disconnect();
  }, { once: true });

  const sizeObserver = new ResizeObserver(() => {
    resize();
    schedule();
  });
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView) schedule();
  });
  viewport.prepend(canvas);
  resize();
  render(performance.now());
  viewport.classList.add("has-studio");
  controls.hidden = false;
  instructions.hidden = false;
  sizeObserver.observe(viewport);
  visibilityObserver.observe(viewport);
}
