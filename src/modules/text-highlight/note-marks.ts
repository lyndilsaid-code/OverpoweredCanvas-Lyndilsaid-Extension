/**
 * The highlighter and the text color tool in Markdown notes (Lyndilsaid Extension): the same bar,
 * colors and gestures as on cards. The note is shown in its editing view (Live Preview), where a
 * point on the screen is a place in the note's own text, so the marks land exactly where the pen
 * went; one edit of the editor, so Undo takes it back.
 */
import type { MarkdownView } from "obsidian";
import { capturePointer } from "../shared";
import { PalmGuard, blurTextFields } from "../../ui/palm-guard";
import type { MarkMode } from "./api";
import { pickedRange, withoutColors, withoutHighlights } from "./source";

/** The parts of CodeMirror's editor used here. */
interface CmView {
	state: { doc: { toString(): string; length: number }; readOnly?: boolean };
	posAtCoords(coords: { x: number; y: number }, precise?: boolean): number | null;
	domAtPos(pos: number): { node: Node; offset: number };
	dispatch(spec: { changes: { from: number; to: number; insert: string }; userEvent?: string }): void;
	scrollDOM: HTMLElement;
	contentDOM: HTMLElement;
}

export function cmOf(view: MarkdownView): CmView | null {
	const cm = (view.editor as unknown as { cm?: CmView } | undefined)?.cm;
	return cm && typeof cm.posAtCoords === "function" ? cm : null;
}

/** How far (px) a press may move and still count as a tap on one word. */
const TAP_SLOP = 6;

/** What opens a line and is not its text: indent, list marks, a task box, heading marks, a quote. */
const LINE_PREFIX = /^(?:[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?|[ \t]*#{1,6}[ \t]+|[ \t]*>[ \t]?|[ \t]+)*/;

/**
 * The stretches of `source` [start, end) a mark may cover: one per line, without what opens the
 * line (bullets, heading marks), comments (`%%…%%`) or a block id at its end.
 */
export function markableStretches(source: string, start: number, end: number): [number, number][] {
	const out: [number, number][] = [];
	let lineStart = source.lastIndexOf("\n", start - 1) + 1;
	while (lineStart <= end && lineStart <= source.length) {
		const nl = source.indexOf("\n", lineStart);
		const lineEnd = nl < 0 ? source.length : nl;
		const line = source.slice(lineStart, lineEnd);
		let from = Math.max(start, lineStart + (LINE_PREFIX.exec(line)?.[0].length ?? 0));
		let to = Math.min(end, lineEnd);
		// A comment or a block id at the end of the line stays out.
		const tail = /\s*(?:%%[^]*?%%|\^[\w-]+)\s*$/.exec(line);
		if (tail) to = Math.min(to, lineStart + tail.index);
		const comment = source.indexOf("%%", from);
		if (comment >= 0 && comment < to) to = comment;
		while (from < to && /\s/.test(source[from]!)) from++;
		while (to > from && /\s/.test(source[to - 1]!)) to--;
		if (from < to) out.push([from, to]);
		if (nl < 0) break;
		lineStart = nl + 1;
	}
	return out;
}

/** Applies `edit` to each stretch, last first (so the places of the others stay). */
export function editStretches(source: string, stretches: [number, number][], edit: (text: string, from: number, to: number) => string): string {
	let text = source;
	for (let i = stretches.length - 1; i >= 0; i--) text = edit(text, stretches[i]![0], stretches[i]![1]);
	return text;
}

export interface NoteMarkHost {
	/** Fills the tool's bar (colors, eraser, the other tool, close). */
	fillBar(bar: HTMLElement, mode: MarkMode, erase: boolean, on: { mode(m: MarkMode): void; erase(): void; picked(): void; close(): void }): void;
	/** The source with the marks of the tool's kind put on (or taken off) [start, end). */
	mark(source: string, start: number, end: number, mode: MarkMode, erase: boolean): string;
	/** The color the preview shows. */
	previewColor(mode: MarkMode): string;
	/** Words could not be placed. */
	failed(): void;
	/** Marks were made in the note. */
	done(view: MarkdownView, mode: MarkMode): void;
	isDone(e: KeyboardEvent): boolean;
}

export class NoteMarkSession {
	private readonly overlay: HTMLElement;
	private readonly bar: HTMLElement;
	private readonly marks: HTMLElement;
	private readonly guard: PalmGuard;
	private erase = false;
	private gesture: { pointerId: number; start: number; end: number; x: number; y: number; moved: boolean } | null = null;
	/** Fingers scroll the note (after a pen was used): the last point of each. */
	private readonly scrolling = new Map<number, number>();

	constructor(
		private readonly view: MarkdownView,
		private readonly cm: CmView,
		public mode: MarkMode,
		private readonly host: NoteMarkHost,
		private readonly onEnd: () => void,
	) {
		const el = view.contentEl;
		el.addClass("opc-hl-note");
		this.overlay = el.createDiv({ cls: "opc-hl-overlay is-note" });
		this.guard = new PalmGuard(this.overlay, { get: () => cm.scrollDOM.scrollTop, set: (v) => (cm.scrollDOM.scrollTop = v as number) });
		blurTextFields(el.doc);
		this.marks = el.createDiv({ cls: "opc-hl-marks" });
		this.bar = el.createDiv({ cls: "opc-hl-bar is-note" });
		this.bar.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.renderBar();
		this.overlay.addEventListener("pointerdown", this.onDown);
		this.overlay.addEventListener("pointermove", this.onMove);
		this.overlay.addEventListener("pointerup", this.onUp);
		this.overlay.addEventListener("pointercancel", this.onCancel);
		this.overlay.addEventListener("lostpointercapture", this.onLost);
		this.overlay.addEventListener("wheel", this.onWheel, { passive: true });
		el.win.addEventListener("keydown", this.onKey, true);
	}

	destroy(): void {
		this.gesture = null;
		this.guard.destroy();
		this.view.contentEl.win.removeEventListener("keydown", this.onKey, true);
		this.overlay.remove();
		this.marks.remove();
		this.bar.remove();
		this.view.contentEl.removeClass("opc-hl-note");
	}

	setMode(mode: MarkMode): void {
		if (mode === this.mode) return;
		this.dropGesture();
		this.mode = mode;
		this.erase = false;
		this.renderBar();
	}

	renderBar(): void {
		this.bar.empty();
		this.bar.toggleClass("is-color", this.mode === "color");
		this.host.fillBar(this.bar, this.mode, this.erase, {
			mode: (m) => this.setMode(m),
			erase: () => {
				this.erase = !this.erase;
				this.renderBar();
			},
			picked: () => {
				this.erase = false;
				this.renderBar();
			},
			close: () => this.onEnd(),
		});
	}

	private onKey = (e: KeyboardEvent) => {
		if (!this.host.isDone(e)) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		this.onEnd();
	};

	private onWheel = (e: WheelEvent) => {
		this.cm.scrollDOM.scrollTop += e.deltaY;
	};

	/** The place in the note under a screen point (the overlay is out of the way meanwhile). */
	private posAt(x: number, y: number): number | null {
		this.overlay.addClass("is-probing");
		try {
			const content = this.cm.contentDOM.getBoundingClientRect();
			if (x < content.left - 20 || x > content.right + 20 || y < content.top || y > content.bottom) return null;
			return this.cm.posAtCoords({ x, y }, false);
		} finally {
			this.overlay.removeClass("is-probing");
		}
	}

	private onDown = (e: PointerEvent) => {
		if (this.guard.down(e)) return;
		if (e.pointerType === "touch" && this.guard.penSeen) {
			// Once a pen was used, fingers scroll the note.
			this.guard.pass(e);
			this.scrolling.set(e.pointerId, e.clientY);
			capturePointer(this.overlay, e.pointerId);
			return;
		}
		if (e.pointerType === "mouse" && e.button !== 0) return;
		if (this.gesture && e.pointerType !== "touch") this.dropGesture();
		if (this.gesture) return;
		const pos = this.posAt(e.clientX, e.clientY);
		if (pos === null) return;
		e.preventDefault();
		e.stopPropagation();
		capturePointer(this.overlay, e.pointerId);
		this.gesture = { pointerId: e.pointerId, start: pos, end: pos, x: e.clientX, y: e.clientY, moved: false };
		this.preview();
	};

	private onMove = (e: PointerEvent) => {
		this.guard.move(e);
		const last = this.scrolling.get(e.pointerId);
		if (last !== undefined) {
			this.cm.scrollDOM.scrollTop += last - e.clientY;
			this.scrolling.set(e.pointerId, e.clientY);
			return;
		}
		const g = this.gesture;
		if (!g || e.pointerId !== g.pointerId) return;
		e.preventDefault();
		if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > TAP_SLOP) g.moved = true;
		const end = this.posAt(e.clientX, e.clientY);
		if (end !== null) g.end = end;
		this.preview();
	};

	private onUp = (e: PointerEvent) => {
		this.guard.up(e);
		if (this.scrolling.delete(e.pointerId)) return;
		const g = this.gesture;
		if (!g || e.pointerId !== g.pointerId) return;
		this.gesture = null;
		this.marks.empty();
		this.apply(g.start, g.end, !g.moved);
	};

	private onCancel = (e: PointerEvent) => {
		this.guard.up(e);
		this.scrolling.delete(e.pointerId);
		if (this.gesture && e.pointerId === this.gesture.pointerId) this.dropGesture();
	};

	private onLost = (e: PointerEvent) => {
		if (this.gesture && e.pointerId === this.gesture.pointerId) this.onUp(e);
		this.scrolling.delete(e.pointerId);
	};

	private dropGesture(): void {
		this.gesture = null;
		this.marks.empty();
	}

	/** The stretches the gesture marks: a tap its whole word, a swipe the characters swiped (line by line). */
	private stretches(source: string, a: number, b: number, tap: boolean): [number, number][] {
		// Places here are between characters; pickedRange counts the end character in.
		const lo = Math.min(a, b);
		const hi = Math.max(a, b);
		if (!tap && hi === lo) return [];
		const [from, to] = tap ? pickedRange(source, a, a, true) : pickedRange(source, lo, hi - 1, false);
		return from < to ? markableStretches(source, from, to) : [];
	}

	private preview(): void {
		this.marks.empty();
		const g = this.gesture;
		if (!g) return;
		const source = this.cm.state.doc.toString();
		const host = this.view.contentEl.getBoundingClientRect();
		const color = this.erase ? "var(--text-faint)" : this.host.previewColor(this.mode);
		for (const [from, to] of this.stretches(source, g.start, g.end, !g.moved)) {
			const range = this.view.contentEl.doc.createRange();
			try {
				const a = this.cm.domAtPos(from);
				const b = this.cm.domAtPos(to);
				range.setStart(a.node, a.offset);
				range.setEnd(b.node, b.offset);
			} catch {
				continue;
			}
			for (const r of Array.from(range.getClientRects())) {
				if (!r.width) continue;
				const m = this.marks.createDiv({ cls: "opc-hl-mark" });
				m.toggleClass("is-underline", this.mode === "color" && !this.erase);
				m.setCssStyles({ left: `${r.left - host.left}px`, top: `${r.top - host.top}px`, width: `${r.width}px`, height: `${r.height}px` });
				m.setCssProps({ "--opc-hl-mark": color });
			}
		}
	}

	private apply(a: number, b: number, tap: boolean): void {
		const source = this.cm.state.doc.toString();
		const stretches = this.stretches(source, a, b, tap);
		if (!stretches.length) return;
		const next = editStretches(source, stretches, (text, from, to) => this.host.mark(text, from, to, this.mode, this.erase));
		if (next === source) return;
		// Only marks may change.
		const bare = (text: string) => withoutColors(withoutHighlights(text));
		if (bare(next) !== bare(source)) {
			this.host.failed();
			return;
		}
		// One change, around what differs.
		let start = 0;
		while (start < source.length && start < next.length && source[start] === next[start]) start++;
		let endOld = source.length;
		let endNew = next.length;
		while (endOld > start && endNew > start && source[endOld - 1] === next[endNew - 1]) {
			endOld--;
			endNew--;
		}
		this.cm.dispatch({ changes: { from: start, to: endOld, insert: next.slice(start, endNew) }, userEvent: "input" });
		this.host.done(this.view, this.mode);
	}
}
