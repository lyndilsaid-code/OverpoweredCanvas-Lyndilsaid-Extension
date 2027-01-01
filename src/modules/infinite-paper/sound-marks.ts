/** When each stroke was written during a recording, and where to start listening for some of them. */
import type { InkSound, Stroke } from "../../data/schema";

/** Before a stroke landed it was being thought and written: listening starts this much earlier (s). */
const LEAD = 3;

/** Every stroke seen during a recording. The first look at a page only learns what is there already. */
export class SoundMarks {
	readonly said: Record<string, number> = {};
	private pages = new Set<string>();
	private known = new Set<string>();
	private arrays = new WeakSet<Stroke[]>();

	look(page: string, drawings: { strokes: Stroke[] }[], seconds: number): void {
		const first = !this.pages.has(page);
		this.pages.add(page);
		for (const d of drawings) {
			if (this.arrays.has(d.strokes)) continue;
			this.arrays.add(d.strokes);
			for (const s of d.strokes) {
				if (this.known.has(s.id)) continue;
				this.known.add(s.id);
				// Words made neat are the same words: not written now.
				if (!first && !s.typed) this.said[s.id] = Math.round(seconds * 10) / 10;
			}
		}
	}
}

/** From where to listen for these strokes (s); null when none was written during it. */
export function heardAt(sound: InkSound | undefined, strokes: Iterable<string>): number | null {
	let at = Infinity;
	for (const id of strokes) at = Math.min(at, sound?.said?.[id] ?? Infinity);
	return at === Infinity ? null : Math.max(0, at - LEAD);
}

export const clock = (seconds: number): string => {
	const s = Math.max(0, Math.floor(seconds));
	const two = (n: number) => String(n).padStart(2, "0");
	return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
