/**
 * On a Boox the stroke under the pen is drawn by the firmware, with Onyx's own pens. The saved
 * stroke is drawn on the sheet with that same pen (PencilDraw.java), so nothing changes when the
 * pen lifts or the page shows. The picture is made once, at the size the stroke was written, and
 * kept (a pen's, whose edge must stay sharp, is made again after a zoom); the file still holds only
 * the stroke's points, and elsewhere the plugin's pens draw them.
 */
import type { Stroke } from "../../../src/data/schema";
import { inkHost } from "../../../src/modules/drawing/api";
import { infinitePaperHost, slowScreen } from "../../../src/modules/infinite-paper/api";
import type { NativeInk } from "./ink-bridge";

interface Picture {
	c: HTMLCanvasElement;
	color: string;
	/** Its left top corner from the stroke's first point, in pixels as written. */
	x: number;
	y: number;
	/** Pixels for each stored unit when it was made. */
	k: number;
}
const PENS: readonly string[] = ["pen", "fountain", "ballpoint"];
/** Pictures kept, in pixels in all (4 bytes each). */
const MOST = 16e6;
/** A sheet just opened makes its pictures over some frames: this long in each (ms). */
const FRAME = 40;

const kept = new Map<string, Picture | null>();
let pixels = 0;
let frameAt = 0;
let spent = 0;
let again = 0;
/** Pictures to make once the view rests; the sheet is drawn again once, when all are there (not at each: it flickered). */
const jobs = new Map<string, () => void>();
const tooLarge = new Map<string, number>();
const REST = 350;

function work(): void {
	again = 0;
	if (slowScreen.moving) return void (again = window.setTimeout(work, REST));
	const t0 = performance.now();
	for (const [key, make] of jobs) {
		if (performance.now() - t0 > FRAME) break;
		jobs.delete(key);
		make();
	}
	if (jobs.size) again = window.setTimeout(work, 30);
	else shown();
}
let shown = () => {};
function later(key: string, make: () => void): void {
	jobs.set(key, make);
	window.clearTimeout(again);
	again = window.setTimeout(work, REST);
}

/** Who draws the pencil (NativeInk.pencilWay): a picture of the other one is no use. */
let way = 0;
export function setPencilLook(next: number): void {
	way = next;
	infinitePaperHost.refreshAll?.();
}

const keyOf = (s: Stroke): string => {
	const n = s.pts.length;
	return `${s.grain && way ? "own|" : ""}${s.id}|${n}|${s.size}|${s.grain}|${(s.pts[n - 3]! - s.pts[0]!).toFixed(1)}|${(s.pts[n - 2]! - s.pts[1]!).toFixed(1)}`;
};

/** Our own pencil's points, one bit each: a wide stroke sent as a byte each kept the page busy for half a second. */
function paintBits(c: HTMLCanvasElement, raw: string): void {
	const g = c.getContext("2d")!;
	const data = g.createImageData(c.width, c.height);
	const px = new Uint32Array(data.data.buffer);
	for (let i = 0, k = 0; i < raw.length; i++, k += 8) {
		const byte = raw.charCodeAt(i);
		if (!byte) continue;
		for (let b = 0; b < 8; b++) if (byte & (1 << b)) px[k + b] = 0xff000000;
	}
	g.putImageData(data, 0, 0);
}

function paint(c: HTMLCanvasElement, black: Uint8Array | null, color: string): void {
	const g = c.getContext("2d")!;
	if (black) {
		const data = g.createImageData(c.width, c.height);
		for (let i = 0; i < black.length; i++) data.data[i * 4 + 3] = black[i]!;
		g.putImageData(data, 0, 0);
	}
	g.globalCompositeOperation = "source-in";
	// The near-black of the default pen is black for the firmware.
	g.fillStyle = /^#1e1e1e$/i.test(color) ? "#000000" : color;
	g.fillRect(0, 0, c.width, c.height);
	g.globalCompositeOperation = "source-over";
}

/** at: where the stored units' zero is on screen now, in pixels; k: pixels for each unit as written. */
function picture(native: Partial<NativeInk>, s: Stroke, color: string, k: number, at: { x: number; y: number }): Picture | null {
	const pts = s.pts.map((v, i) => (i % 3 === 2 ? (s.uniform ? 0.5 : v) : Math.round((v * k + (i % 3 ? at.y : at.x)) * 100) / 100));
	const said = native.pencil!(JSON.stringify({ pen: s.tool, pts, tilt: s.tilt, width: Math.round(s.size * k * 10) / 10 }));
	const cut = said.indexOf(";");
	if (cut < 0) return null;
	const [left, top, w, h, bits] = said.slice(0, cut).split(",").map(Number) as [number, number, number, number, number?];
	const raw = atob(said.slice(cut + 1));
	if (!(w > 0 && h > 0) || raw.length !== (bits ? (w * h + 7) >> 3 : w * h)) return null;
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	if (bits) paintBits(c, raw);
	paint(c, bits ? null : Uint8Array.from(raw, (v) => v.charCodeAt(0)), color);
	return { c, color, x: left - pts[0]!, y: top - pts[1]!, k };
}

export function startOnyxPencil(native: Partial<NativeInk>): void {
	if (!native.pencil) return;
	way = native.pencilWay?.() ?? 0;
	// What the page drew live (along the ruler) keeps the page's look when the pen lifts.
	const here = new Set<string>();
	inkHost.drawnHere = (id) => void here.add(id);
	shown = () => {
		if (slowScreen.hold?.()) return void slowScreen.held?.();
		infinitePaperHost.refreshAll?.();
		window.setTimeout(() => again || native.refresh?.(), 200);
	};
	inkHost.paintPencil = (g, s, color, scale) => {
		if (s.pts.length < 6 || s.dash || s.opacity !== undefined || here.has(s.id) || (!s.grain && !PENS.includes(s.tool))) return false;
		// Without pressure the plugin's pens are the even ones; the ballpoint is even here.
		if (s.uniform && s.tool !== "ballpoint" && !(s.grain && way)) return false;
		const m = g.getTransform();
		// The paper's points were one pixel each when the stroke was written.
		let k = s.grain ? 1 / s.grain : scale;
		const asWritten = Math.abs(scale / k - 1) < 0.01;
		if (asWritten) k = scale;
		const key = keyOf(s);
		let p = kept.get(key);
		const now = performance.now();
		// A view that moves is drawn coarser, so its scale says nothing: what there is does, and nothing is made now.
		if (slowScreen.moving) {
			if (!p) return false;
		} else if (p === undefined || (p && !s.grain && (scale / p.k > 1.25 || scale / p.k < 0.8))) {
			// (A canvas out of the page only prepares: the sheet is where the one on show is.)
			const r = (g.canvas.isConnected ? g.canvas : document.querySelector(".opc-paper canvas") ?? g.canvas).getBoundingClientRect();
			const px = window.devicePixelRatio || 1;
			// Where it was written, when it still is there: the firmware's own points can be found by it.
			const at = asWritten ? { x: m.e + r.left * px, y: m.f + r.top * px } : { x: 0, y: 0 };
			const make = () => {
				const old = kept.get(key);
				const made = picture(native, s, color, k, at);
				// Too large a picture at this zoom: the one there was stays.
				if (!made && old) return void tooLarge.set(key, k);
				if (made) pixels += made.c.width * made.c.height;
				if (old) pixels -= old.c.width * old.c.height;
				kept.delete(key);
				kept.set(key, made);
			};
			if (now - frameAt > 60) [frameAt, spent] = [now, 0];
			if (p === undefined && spent <= FRAME) {
				make();
				spent += performance.now() - now;
				p = kept.get(key);
			} else if (tooLarge.get(key) !== k) later(key, make);
			if (p === undefined) return false;
		}
		kept.delete(key);
		// Used last, dropped last.
		kept.set(key, p!);
		for (const [first, o] of kept) {
			if (pixels <= MOST || first === key) break;
			if (o) pixels -= o.c.width * o.c.height;
			kept.delete(first);
		}
		if (!p) return false;
		if (p.color !== color) {
			paint(p.c, null, color);
			p.color = color;
		}
		const x = m.e + s.pts[0]! * scale;
		const y = m.f + s.pts[1]! * scale;
		const f = scale / p.k;
		// A pen's edge blown up this far is a blur: the plugin's own pen is sharp until the new picture is there.
		if (!s.grain && f > 2.5) return false;
		const smooth = g.imageSmoothingEnabled;
		g.setTransform(1, 0, 0, 1, 0, 0);
		if (Math.abs(f - 1) < 0.01) g.drawImage(p.c, Math.round(x + p.x), Math.round(y + p.y));
		else {
			g.imageSmoothingEnabled = f < 3;
			g.drawImage(p.c, x + p.x * f, y + p.y * f, p.c.width * f, p.c.height * f);
		}
		g.imageSmoothingEnabled = smooth;
		g.setTransform(m);
		return true;
	};
}
