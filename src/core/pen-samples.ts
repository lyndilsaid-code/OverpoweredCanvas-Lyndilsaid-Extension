/**
 * Every position of the pen since the last event, once. iPads sometimes hand over the samples of the
 * event before again (the same 8 to 12 positions): drawn as they come, the line jumps back and is
 * traced twice, which shows as many small strokes once zoomed into (27 Dec).
 */
interface Sample {
	x: number;
	y: number;
	p: number;
}

/** How many samples at the start of `next` only repeat the end of `before` (pure). */
export function repeated(before: readonly Sample[], next: readonly Sample[]): number {
	for (let n = Math.min(before.length, next.length); n > 0; n--) {
		const from = before.length - n;
		let same = true;
		for (let i = 0; same && i < n; i++) {
			const [a, b] = [before[from + i]!, next[i]!];
			same = a.x === b.x && a.y === b.y && a.p === b.p;
		}
		if (same) return n;
	}
	return 0;
}

const KEEP = 64;
/** A pause this long (ms) starts anew. */
const PAUSE = 300;
const tails = new Map<number, { at: number; samples: Sample[] }>();

/** How many samples an event holds, repeated ones included. */
export const samplesIn = (evt: PointerEvent): number => (typeof evt.getCoalescedEvents === "function" ? evt.getCoalescedEvents().length : 0) || 1;

/** The new samples of a pointermove; may be empty when it brought nothing new. */
export function penSamples(evt: PointerEvent): PointerEvent[] {
	const all = typeof evt.getCoalescedEvents === "function" ? evt.getCoalescedEvents() : [];
	const events = all.length ? all : [evt];
	const samples = events.map((e) => ({ x: e.clientX, y: e.clientY, p: e.pressure }));
	const tail = tails.get(evt.pointerId);
	const before = tail && evt.timeStamp - tail.at < PAUSE ? tail.samples : [];
	const skip = repeated(before, samples);
	if (tails.size > 20) tails.clear();
	tails.set(evt.pointerId, { at: evt.timeStamp, samples: [...before, ...samples.slice(skip)].slice(-KEEP) });
	return events.slice(skip);
}
