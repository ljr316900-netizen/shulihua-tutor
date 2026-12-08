import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const iconsDir = path.join(rootDir, 'public', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

// Precompute CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, height, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const idx = (y * width + x) * 4;
  const alpha = Math.min(1, a);
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = Math.min(255, Math.round(buf[idx + 3] + (255 - buf[idx + 3]) * alpha));
}

function drawDisc(buf, width, height, cx, cy, radius, r, g, b, a = 1) {
  const minX = Math.floor(cx - radius - 1);
  const maxX = Math.ceil(cx + radius + 1);
  const minY = Math.floor(cy - radius - 1);
  const maxY = Math.ceil(cy + radius + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = Math.max(0, Math.min(1, radius + 0.6 - d));
      if (cov > 0) blendPixel(buf, width, height, x, y, r, g, b, a * cov);
    }
  }
}

function drawEllipseRing(buf, size, cx, cy, rx, ry, angleRad, thickness, r, g, b, a = 1) {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const steps = size * 3;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const lx = rx * Math.cos(t);
    const ly = ry * Math.sin(t);
    const px = cx + lx * cosA - ly * sinA;
    const py = cy + lx * sinA + ly * cosA;
    drawDisc(buf, size, size, px, py, thickness * 0.5, r, g, b, a);
  }
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cornerR = size * 0.22;

  // Background gradient (#0f172a -> #1e1b4b) with rounded mask
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      // Rounded rect signed distance
      const qx = Math.abs(px - size / 2) - (size / 2 - cornerR);
      const qy = Math.abs(py - size / 2) - (size / 2 - cornerR);
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerR;
      const mask = Math.max(0, Math.min(1, 0.5 - dist));
      if (mask <= 0) continue;

      const t = (x + y) / (2 * size);
      // Subtle diagonal glow
      const glow = Math.exp(-Math.hypot((px - size * 0.28) / size, (py - size * 0.22) / size) * 2.4);
      const r = Math.min(255, Math.round(15 + t * 22 + glow * 34));
      const g = Math.min(255, Math.round(23 + t * 10 + glow * 45));
      const b = Math.min(255, Math.round(42 + t * 52 + glow * 85));

      const idx = (y * size + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(255 * mask);
    }
  }

  const cx = size * 0.5;
  const cy = size * 0.5;
  const stroke = Math.max(2, size * 0.036);

  // Subtle coordinate grid lines
  for (let i = 1; i <= 3; i++) {
    const pos = Math.round((size * i) / 4);
    for (let k = Math.round(size * 0.14); k < Math.round(size * 0.86); k++) {
      blendPixel(buf, size, size, k, pos, 148, 163, 184, 0.08);
      blendPixel(buf, size, size, pos, k, 148, 163, 184, 0.08);
    }
  }

  // Three atomic orbital ellipses (Cyan / Indigo / Emerald)
  drawEllipseRing(buf, size, cx, cy, size * 0.34, size * 0.135, Math.PI / 6, stroke, 56, 189, 248, 0.92);
  drawEllipseRing(buf, size, cx, cy, size * 0.34, size * 0.135, -Math.PI / 6, stroke, 129, 140, 248, 0.92);
  drawEllipseRing(buf, size, cx, cy, size * 0.34, size * 0.135, Math.PI / 2, stroke, 52, 211, 153, 0.85);

  // Sine wave across middle (Math function accent in warm gold)
  const waveSteps = size * 3;
  for (let i = 0; i < waveSteps; i++) {
    const u = i / waveSteps;
    const wx = size * (0.16 + u * 0.68);
    const wy = cy - Math.sin((u - 0.5) * Math.PI * 2.2) * (size * 0.11);
    drawDisc(buf, size, size, wx, wy, stroke * 0.55, 251, 191, 36, 0.95);
  }

  // Nucleus core
  drawDisc(buf, size, size, cx, cy, size * 0.068, 248, 250, 252, 1);
  drawDisc(buf, size, size, cx, cy, size * 0.042, 56, 189, 248, 1);

  // Orbit electrons
  drawDisc(buf, size, size, cx + size * 0.295, cy + size * 0.17, size * 0.028, 251, 191, 36, 1);
  drawDisc(buf, size, size, cx - size * 0.295, cy - size * 0.17, size * 0.028, 52, 211, 153, 1);

  return encodePNG(size, size, buf);
}

const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e1b4b"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <g fill="none" stroke-width="18" stroke-linecap="round">
    <ellipse cx="256" cy="256" rx="174" ry="70" transform="rotate(30 256 256)" stroke="#38bdf8" opacity="0.92"/>
    <ellipse cx="256" cy="256" rx="174" ry="70" transform="rotate(-30 256 256)" stroke="#818cf8" opacity="0.92"/>
    <ellipse cx="256" cy="256" rx="174" ry="70" transform="rotate(90 256 256)" stroke="#34d399" opacity="0.85"/>
    <path d="M 82 256 Q 168 156 256 256 T 430 256" stroke="#fbbf24" stroke-width="20"/>
  </g>
  <circle cx="256" cy="256" r="34" fill="#f8fafc"/>
  <circle cx="256" cy="256" r="20" fill="#38bdf8"/>
  <circle cx="407" cy="343" r="14" fill="#fbbf24"/>
  <circle cx="105" cy="169" r="14" fill="#34d399"/>
</svg>
`;

fs.writeFileSync(path.join(iconsDir, 'icon.svg'), svgContent, 'utf8');
fs.writeFileSync(path.join(iconsDir, 'icon-192.png'), renderIcon(192));
fs.writeFileSync(path.join(iconsDir, 'icon-512.png'), renderIcon(512));

console.log('Generated icons in:', iconsDir);
