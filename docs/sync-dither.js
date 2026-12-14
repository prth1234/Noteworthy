// Horizon and ordered Bayer dithering adapted from Magic UI Dither (MIT).
// https://magicui.design/docs/components/dither
const vertexSource = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec2 uView;
uniform float uTime;
out vec4 outColor;
const int uMatrix = 4;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    sum += amp * noise(p);
    p = turn * p * 2.0 + 11.7;
    amp *= 0.5;
  }
  return sum;
}

float bayer(vec2 cell) {
  vec2 c = floor(cell);
  float sum = 0.0;
  float cells = float(uMatrix * uMatrix);
  float weight = cells * 0.25;
  int levels = uMatrix == 8 ? 3 : (uMatrix == 4 ? 2 : 1);
  for (int i = 0; i < 3; i++) {
    if (i >= levels) break;
    vec2 b = mod(c, 2.0);
    sum += weight * mod(2.0 * b.x + 3.0 * b.y, 4.0);
    c = floor(c * 0.5);
    weight *= 0.25;
  }
  return (sum + 0.5) / cells;
}

float field(vec2 uv, float t) {
  vec2 p = uv * uSize;
  vec2 size = uSize;
  float r = max(min(size.x * 0.42, size.y * 0.8), 90.0);
  vec2 d = (p - vec2(0.5 * size.x, -0.15 * r)) / vec2(1.25 * r, r);
  float wobble = fbm(vec2(atan(d.y, d.x) * 1.8, t * 0.04)) - 0.5;
  float rim = length(d) * (1.0 + 0.14 * wobble);
  float sun = exp(-3.4 * max(rim - 0.42, 0.0)) * 0.78;
  float h = p.y / r;
  float drift = (fbm(vec2(p.x / 320.0, t * 0.03)) - 0.5) * 2.4;
  float band = 0.5 + 0.5 * sin(log(1.0 + 7.0 * h) * 8.0 - t * 0.45 + drift);
  float haze = smoothstep(0.25, 0.95, band) * exp(-1.9 * h) * 0.5;
  float ground = exp(-p.y / 22.0) * 0.32;
  float sides = smoothstep(0.0, 0.2, uv.x) * smoothstep(1.0, 0.8, uv.x);
  return (sun * (1.0 + haze) + haze * 0.35 + ground) * sides * (1.0 + 0.04 * sin(t * 0.4));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uView;
  float density = clamp((field(uv, uTime) - 0.025) * 0.82, 0.0, 1.0);
  float dotAlpha = step(bayer(gl_FragCoord.xy), density) * 0.5;
  outColor = vec4(vec3(1.0), dotAlpha);
}`;

function createProgram(gl) {
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

function mountDither(canvas) {
  if (!canvas || !("IntersectionObserver" in window) || !("ResizeObserver" in window)) return;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: false });
  if (!gl) return;
  const program = createProgram(gl);
  if (!program) return;

  const map = canvas.parentElement;
  const uniforms = Object.fromEntries(["uSize", "uView", "uTime"].map((name) => [name, gl.getUniformLocation(program, name)]));
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let visible = false;
  let lastDraw = 0;
  let elapsed = 0;

  gl.useProgram(program);

  function render() {
    gl.uniform1f(uniforms.uTime, elapsed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick(time) {
    frame = 0;
    if (time - lastDraw >= 42) {
      elapsed += Math.min(time - lastDraw, 60) / 1000;
      lastDraw = time;
      render();
    }
    schedule();
  }

  function schedule() {
    if (!frame && visible && !document.hidden && !reducedMotion.matches) {
      frame = requestAnimationFrame(tick);
    } else if (frame && (!visible || document.hidden || reducedMotion.matches)) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  const sizes = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    canvas.width = Math.ceil(width / 4);
    canvas.height = Math.ceil(height / 4);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.uSize, width, height);
    gl.uniform2f(uniforms.uView, canvas.width, canvas.height);
    render();
    map.classList.add("has-dither");
  });
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  });

  sizes.observe(map);
  visibility.observe(map);
  document.addEventListener("visibilitychange", schedule);
  reducedMotion.addEventListener("change", schedule);
  canvas.addEventListener("webglcontextlost", () => {
    visible = false;
    schedule();
    map.classList.remove("has-dither");
    sizes.disconnect();
    visibility.disconnect();
    document.removeEventListener("visibilitychange", schedule);
    reducedMotion.removeEventListener("change", schedule);
  }, { once: true });
}

mountDither(document.querySelector(".sync-dither"));
