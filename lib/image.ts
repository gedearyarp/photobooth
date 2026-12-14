import { BOOTH, CELL_H, CELL_W } from "./config";

// Grab one mirrored, center-cropped, black & white frame from the live camera.
export function captureFrame(video: HTMLVideoElement): string {
  const c = document.createElement("canvas");
  c.width = CELL_W;
  c.height = CELL_H;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  const target = CELL_W / CELL_H;
  let sw = vw;
  let sh = vw / target;
  if (sh > vh) {
    sh = vh;
    sw = vh * target;
  }
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;

  ctx.save();
  ctx.translate(CELL_W, 0);
  ctx.scale(-1, 1); // selfie mirror
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, CELL_W, CELL_H);
  ctx.restore();

  // Manual B&W + contrast + grain + vignette (ctx.filter isn't reliable on Safari).
  const img = ctx.getImageData(0, 0, CELL_W, CELL_H);
  const d = img.data;
  const cx = CELL_W / 2;
  const cy = CELL_H / 2;
  const maxR = Math.hypot(cx, cy);
  for (let y = 0; y < CELL_H; y++) {
    for (let x = 0; x < CELL_W; x++) {
      const i = (y * CELL_W + x) * 4;
      let l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      l = l / 255;
      l = l * l * (3 - 2 * l); // S-curve contrast
      l = l * 255 * 1.04 + 6;
      const r = Math.hypot(x - cx, y - cy) / maxR;
      l *= 1 - 0.28 * r * r; // vignette
      l += (Math.random() - 0.5) * 22; // grain
      l = l < 0 ? 0 : l > 255 ? 255 : l;
      d[i] = d[i + 1] = d[i + 2] = l;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/jpeg", 0.8);
}

// Small low-quality frame, used only as a fallback live preview when WebRTC can't connect.
export function peekFrame(video: HTMLVideoElement, c: HTMLCanvasElement): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const W = 320;
  const H = 256;
  c.width = W;
  c.height = H;
  const target = W / H;
  let sw = vw;
  let sh = vw / target;
  if (sh > vh) {
    sh = vh;
    sw = vh * target;
  }
  const ctx = c.getContext("2d")!;
  ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
  return c.toDataURL("image/jpeg", 0.55);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
}

export type Column = { name: string; city: string; time: string; frames: string[] };

function cssFont(varName: string, fallback: string) {
  const v = getComputedStyle(document.body).getPropertyValue(varName).trim();
  return v || fallback;
}

const RED = "#c8102e";
const BLUE = "#1d3c8f";
const PAPER = "#f4efe4";
const INK = "#151515";

// Build the final printable strip: two columns, airmail border, postmark.
export async function composeStrip(cols: [Column, Column], room: string): Promise<string> {
  const B = 22; // airmail stripe border
  const PAD = 34;
  const GAP = 14;
  const HEAD = 118;
  const FOOT = 230;
  const W = B * 2 + PAD * 2 + CELL_W * 2 + GAP;
  const H = B * 2 + HEAD + CELL_H * 4 + GAP * 3 + FOOT;

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const display = cssFont("--font-display", "Impact, sans-serif");
  const mono = cssFont("--font-mono", "Courier New, monospace");

  // Airmail diagonal stripes
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(B, B, W - B * 2, H - B * 2);
  ctx.clip("evenodd");
  const stripe = 26;
  for (let k = -H, n = 0; k < W + H; k += stripe, n++) {
    const col = [RED, PAPER, BLUE, PAPER][n % 4];
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + stripe, 0);
    ctx.lineTo(k + stripe - H, H);
    ctx.lineTo(k - H, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Paper grain
  const g = ctx.getImageData(B, B, W - B * 2, H - B * 2);
  for (let i = 0; i < g.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    g.data[i] += n;
    g.data[i + 1] += n;
    g.data[i + 2] += n;
  }
  ctx.putImageData(g, B, B);

  // Column headers
  const x0 = B + PAD;
  const xs = [x0, x0 + CELL_W + GAP];
  ctx.fillStyle = INK;
  cols.forEach((col, ci) => {
    ctx.font = `60px ${display}`;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(col.name.toUpperCase().slice(0, 14), xs[ci], B + 66);
    ctx.font = `bold 22px ${mono}`;
    ctx.fillStyle = ci === 0 ? RED : BLUE;
    const sub = col.name && col.name !== col.city ? `${col.city.toUpperCase()} · ${col.time}` : `LOCAL TIME ${col.time}`;
    ctx.fillText(sub.slice(0, 34), xs[ci] + 2, B + 98);
    ctx.fillStyle = INK;
  });

  // Photos
  const yTop = B + HEAD;
  for (let ci = 0; ci < 2; ci++) {
    for (let r = 0; r < 4; r++) {
      const y = yTop + r * (CELL_H + GAP);
      const src = cols[ci].frames[r];
      if (src) {
        const im = await loadImage(src);
        ctx.drawImage(im, xs[ci], y, CELL_W, CELL_H);
      } else {
        ctx.fillStyle = "#cfc9bd";
        ctx.fillRect(xs[ci], y, CELL_W, CELL_H);
      }
    }
  }

  // Footer
  const fy = yTop + CELL_H * 4 + GAP * 3;
  ctx.fillStyle = INK;
  ctx.font = `86px ${display}`;
  ctx.fillText(BOOTH.stripTitle, x0, fy + 112);
  ctx.font = `bold 24px ${mono}`;
  const date = new Date()
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    .toUpperCase();
  ctx.fillText(`${BOOTH.name}  ·  ${date}`, x0 + 4, fy + 156);
  ctx.fillStyle = RED;
  ctx.fillText(BOOTH.site, x0 + 4, fy + 192);
  ctx.fillStyle = INK;

  // Postmark stamp, slightly rotated, overlapping the last photo
  const px = W - B - PAD - 120;
  const py = fy + 100;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-0.22);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = RED;
  ctx.fillStyle = RED;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 92, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.font = `30px ${display}`;
  ctx.fillText("PAR AVION", 0, -18);
  ctx.font = `bold 20px ${mono}`;
  ctx.fillText(date, 0, 14);
  ctx.font = `bold 15px ${mono}`;
  ctx.fillText("✈ VIA AIRMAIL ✈", 0, 44);
  ctx.restore();

  return c.toDataURL("image/jpeg", 0.92);
}
