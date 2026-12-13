import { CanvasTexture, SRGBColorSpace } from "./vendor/three-0.162.0.module.min.js";

const ink = "#f7f1ff";
const dim = "#aaa2b6";
const yellow = "#ffe32e";

function makeTexture(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function rect(ctx, x, y, w, h, color, radius = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function text(ctx, value, x, y, size, color, weight = 500, family = "system-ui, sans-serif") {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function lines(ctx, x, y, widths, color, spacing = 17) {
  widths.forEach((width, index) => rect(ctx, x, y + index * spacing, width, 5, color, 2));
}

function appFrame(ctx) {
  rect(ctx, 0, 0, 1000, 600, "#19171e");
  rect(ctx, 0, 0, 210, 600, "#24212b");
  rect(ctx, 210, 55, 1, 545, "#39323f");
  rect(ctx, 0, 0, 1000, 55, "#24212b");
  rect(ctx, 0, 55, 1000, 1, "#39323f");
  ["#ff6259", "#ffca4d", "#48cd7b"].forEach((color, i) => {
    rect(ctx, 24 + 22 * i, 23, 11, 11, color, 6);
  });
  text(ctx, "Noteworthy", 867, 35, 16, dim, 650);
  text(ctx, "Workspace", 22, 115, 20, ink, 720);
  text(ctx, "+   New note", 22, 157, 16, dim);
  text(ctx, "⌕   Search", 22, 190, 16, dim);
  text(ctx, "NOTES", 22, 247, 12, dim, 700, "monospace");
  rect(ctx, 12, 266, 186, 35, "#3a3246", 7);
  ["Field notes", "Reading list", "Project checklist", "Studio ideas"].forEach((note, index) => {
    const y = 290 + 40 * index;
    rect(ctx, 23, y - 11, 8, 11, index ? "#746c80" : yellow, 2);
    text(ctx, note, 42, y, 15, index ? dim : ink, index ? 480 : 650);
  });
  text(ctx, "⚙   Settings", 22, 574, 15, dim);
}

function editor(ctx) {
  text(ctx, "Field notes", 275, 156, 58, ink, 720);
  text(ctx, "A place for ideas worth keeping.", 278, 204, 22, dim);
  rect(ctx, 278, 230, 595, 1, "#4a4155");
  text(ctx, "What I’m working on", 278, 284, 26, ink, 680);
  ["Sketch the first idea", "Collect the useful references", "Make time for a second draft"].forEach((item, index) => {
    const y = 326 + index * 40;
    rect(ctx, 278, y - 16, 19, 19, index ? "#494151" : yellow, 4);
    if (!index) text(ctx, "✓", 280, y - 1, 16, "#1f1c12", 800);
    text(ctx, item, 310, y, 19, ink);
  });
  rect(ctx, 278, 446, 593, 76, "#30283d", 11);
  text(ctx, "/", 300, 492, 26, yellow, 650, "monospace");
  text(ctx, "Add a block", 331, 491, 19, ink, 600);
  lines(ctx, 695, 473, [145, 102], "#625477");
}

function search(ctx) {
  editor(ctx);
  rect(ctx, 0, 0, 1000, 600, "rgba(8, 7, 13, .64)");
  rect(ctx, 208, 112, 580, 355, "#4d4260", 18);
  rect(ctx, 211, 115, 574, 349, "#292333", 16);
  text(ctx, "Search your notes", 260, 171, 26, ink, 700);
  rect(ctx, 244, 192, 509, 59, "#17141e", 9);
  text(ctx, "⌕   project", 262, 229, 23, ink);
  rect(ctx, 604, 208, 132, 27, "#4a3d57", 5);
  text(ctx, "⌘ K", 648, 228, 16, yellow, 700);
  ["Project checklist", "Studio ideas", "Field notes"].forEach((item, index) => {
    const y = 285 + 53 * index;
    if (!index) rect(ctx, 244, y - 17, 509, 43, "#4b3d61", 7);
    text(ctx, item, 265, y + 11, 19, index ? dim : ink, 600);
    text(ctx, "Note", 682, y + 10, 15, dim);
  });
}

function themes(ctx) {
  text(ctx, "Make it yours", 270, 148, 50, ink, 720);
  text(ctx, "Choose the colors you like to write in.", 274, 193, 21, dim);
  const variations = [
    ["#eae3f2", "#272036", "#a795c1", "Light Graphite"],
    ["#e9d2ad", "#3b2a1f", "#b09464", "Warm Paper"],
    ["#3c3449", "#faf1ff", "#c3a9e3", "Dark Graphite"],
    ["#2a3e59", "#f5f8ff", "#98b3d9", "Midnight"],
  ];
  variations.forEach(([surface, foreground, guide, label], index) => {
    const x = 273 + (index % 2) * 303;
    const y = 229 + Math.floor(index / 2) * 146;
    rect(ctx, x, y, 280, 125, surface, 11);
    text(ctx, "Aa", x + 15, y + 48, 34, foreground, 700);
    lines(ctx, x + 88, y + 27, [156, 105], guide);
    text(ctx, label, x + 16, y + 95, 18, foreground, 630);
  });
}

const previews = { editor, search, themes };

export function workspaceTexture(view) {
  return makeTexture(1000, 600, (ctx) => {
    appFrame(ctx);
    previews[view](ctx);
  });
}

export function keyTexture(label, detail, color = "#242022") {
  return makeTexture(256, 256, (ctx) => {
    ctx.textAlign = "center";
    text(ctx, label, 128, 151, label.length > 1 ? 85 : 111, color, 750);
    text(ctx, detail, 128, 209, 25, color, 700, "monospace");
  });
}
