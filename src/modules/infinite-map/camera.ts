/**
 * The infinite map's camera (pure, unit-tested). It is held in the units of one card, the
 * anchor: (cx, cy) is the anchor-unit point at the middle of the screen and z the screen pixels per
 * anchor unit. As the view moves, the camera passes to the card nearest the middle of the screen
 * whose size on screen is closest to its own (rebase), so z stays near 1 and the numbers stay
 * small however far in or out the view goes: the zoom has no limit and never loses precision.
 */
import type { Rel } from "./layout";

export interface Camera {
	anchor: string;
	cx: number;
	cy: number;
	z: number;
}

export interface Screen {
	/** Middle of the view (screen px). */
	mx: number;
	my: number;
}

/** A card's screen transform: card point p ↦ k·p + (ox, oy) on screen. */
export interface ScreenRel {
	k: number;
	ox: number;
	oy: number;
}

export function onScreen(cam: Camera, screen: Screen, rel: Rel): ScreenRel {
	return { k: rel.s * cam.z, ox: (rel.tx - cam.cx) * cam.z + screen.mx, oy: (rel.ty - cam.cy) * cam.z + screen.my };
}

/** The anchor-unit point under a screen point. */
export function toAnchor(cam: Camera, screen: Screen, x: number, y: number): { x: number; y: number } {
	return { x: cam.cx + (x - screen.mx) / cam.z, y: cam.cy + (y - screen.my) / cam.z };
}

/** Zooms by `factor` around the screen point (x, y): that point stays under the pointer. */
export function zoomAt(cam: Camera, screen: Screen, x: number, y: number, factor: number): Camera {
	if (!Number.isFinite(factor) || factor <= 0) return cam;
	const p = toAnchor(cam, screen, x, y);
	const z = cam.z * factor;
	return { anchor: cam.anchor, z, cx: p.x - (x - screen.mx) / z, cy: p.y - (y - screen.my) / z };
}

/** Moves the view by a screen distance. */
export function panBy(cam: Camera, dx: number, dy: number): Camera {
	return { ...cam, cx: cam.cx - dx / cam.z, cy: cam.cy - dy / cam.z };
}

/**
 * The same view, held in another card's units. `rel` is that card's transform into the current
 * anchor's units.
 */
export function rebase(cam: Camera, to: string, rel: Rel): Camera {
	return { anchor: to, z: cam.z * rel.s, cx: (cam.cx - rel.tx) / rel.s, cy: (cam.cy - rel.ty) / rel.s };
}

/** A camera showing a card's box centered at `zoom` screen px per card unit. */
export function cameraOn(id: string, w: number, h: number, zoom: number): Camera {
	return { anchor: id, cx: w / 2, cy: h / 2, z: zoom };
}

/**
 * The camera part way (t in 0…1) from `a` to `b`, both in the same anchor's units: the zoom moves
 * evenly in scale (log), and the middle so that it keeps pace with the zoom (a long trip at a
 * small scale does not rush past at a large one).
 */
export function between(a: Camera, b: Camera, t: number): Camera {
	const la = Math.log(a.z);
	const lb = Math.log(b.z);
	const z = Math.exp(la + (lb - la) * t);
	// Weight of the move: share of 1/z travelled (screen-steady when the zoom changes a lot).
	let w = t;
	if (Math.abs(lb - la) > 1e-6) {
		const ia = 1 / a.z;
		const ib = 1 / b.z;
		w = (ia - 1 / z) / (ia - ib);
	}
	return { anchor: a.anchor, z, cx: a.cx + (b.cx - a.cx) * w, cy: a.cy + (b.cy - a.cy) * w };
}

/** Ease in and out. */
export function ease(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
