// Generates icon.png (128x128) with no image dependency — zlib is enough.
// Run with: node scripts/make-icon.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const SIZE = 128;

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return c >>> 0;
});

function crc32(buf) {
	let c = 0xffffffff;
	for (const b of buf) {
		c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
	}
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}

/**
 * An original mark that sits next to the Foundry family visually — a flat-top
 * hexagon (crucible / chip die) in an Azure-blue to violet gradient, holding a
 * chat bubble. Deliberately not a copy of Microsoft's logo: their brand
 * guidelines don't allow third-party extensions to reuse the real mark.
 */

/** Signed distance to a rounded rectangle, for cheap anti-aliasing. */
function roundedRectDistance(x, y, cx, cy, halfW, halfH, radius) {
	const dx = Math.abs(x - cx) - (halfW - radius);
	const dy = Math.abs(y - cy) - (halfH - radius);
	const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
	return outside + Math.min(Math.max(dx, dy), 0) - radius;
}

/**
 * Signed distance to a flat-top regular hexagon whose apothem is `r`.
 * Note kx is negative — that fold is what turns the quadrant into a hexagon;
 * with a positive kx you get a near-rectangle instead.
 */
function hexagonDistance(x, y, cx, cy, r) {
	const kx = -0.8660254037844386; // -cos(30°)
	const ky = 0.5;
	const kz = 0.5773502691896257; // tan(30°)
	let px = Math.abs(x - cx);
	let py = Math.abs(y - cy);
	const fold = 2 * Math.min(kx * px + ky * py, 0);
	px -= fold * kx;
	py -= fold * ky;
	px -= Math.min(Math.max(px, -kz * r), kz * r);
	py -= r;
	return Math.hypot(px, py) * Math.sign(py);
}

/** 0..1 coverage from a signed distance, giving a 1px soft edge. */
function cover(distance) {
	return Math.min(Math.max(0.5 - distance, 0), 1);
}

const px = Buffer.alloc(SIZE * SIZE * 4);
const mid = SIZE / 2;

for (let y = 0; y < SIZE; y++) {
	for (let x = 0; x < SIZE; x++) {
		const cx = x + 0.5;
		const cy = y + 0.5;

		// Body: hexagon, shrunk by the corner radius then grown back round.
		const ROUND = 9;
		const body = cover(hexagonDistance(cx, cy, mid, mid, 56 - ROUND) - ROUND);

		// Azure blue -> violet along the diagonal.
		const t = Math.min(Math.max((cx + cy) / (2 * SIZE), 0), 1);
		let r = Math.round(15 + 124 * t);
		let g = Math.round(108 - 16 * t);
		let b = Math.round(189 + 57 * t);

		// A chat bubble: rounded rect plus a tail wedge at the bottom left.
		const bubble = cover(roundedRectDistance(cx, cy, mid, mid - 4, 30, 22, 9));
		const tail = cover(roundedRectDistance(cx, cy, mid - 16, mid + 20, 9, 9, 3));
		let ink = Math.max(bubble, Math.min(tail, cover(cx - cy + 14)));

		// Three dots, punched back out of the bubble.
		let dots = 0;
		for (const off of [-13, 0, 13]) {
			dots = Math.max(dots, cover(Math.hypot(cx - (mid + off), cy - (mid - 4)) - 4));
		}
		ink = Math.max(ink - dots, 0);

		r = Math.round(r + (255 - r) * ink);
		g = Math.round(g + (255 - g) * ink);
		b = Math.round(b + (255 - b) * ink);

		const o = (y * SIZE + x) * 4;
		px[o] = r;
		px[o + 1] = g;
		px[o + 2] = b;
		px[o + 3] = Math.round(255 * body);
	}
}

// Each scanline needs a filter byte; 0 = none.
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
	raw[y * (SIZE * 4 + 1)] = 0;
	px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA

writeFileSync(
	new URL('../icon.png', import.meta.url),
	Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0)),
	])
);

console.log('wrote icon.png');
