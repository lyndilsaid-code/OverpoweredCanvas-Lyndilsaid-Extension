/**
 * The ways of looking at a canvas (infinite paper, mind map, table, grids, columns, 3D, flash
 * cards, grid pages): each says whether it is open and where the user is in it, and can be opened
 * there again. View memory keeps this per file, so a canvas reopens in the mode it was left in
 * (29 Dec). What a mode gives is stored as it is: plain data, checked again by the mode itself
 * when it opens (the map may have changed meanwhile).
 */
import type { CanvasLike } from "../internals/types";
import { logError } from "./log";

export type ModeState = Record<string, unknown>;

export interface StoredMode {
	id: string;
	state: ModeState;
}

export interface CanvasMode {
	id: string;
	/** Modes that others open on top of come first (the infinite paper: 0, the others 1). */
	rank: 0 | 1;
	/** Where the user is in it; null while it is not open. */
	state(canvas: CanvasLike): ModeState | null;
	open(canvas: CanvasLike, state: ModeState): void;
}

export class CanvasModes {
	private readonly modes = new Map<string, CanvasMode>();
	/** Called when a mode opened or closed, or the user moved in it to another card or place. */
	onChange: ((canvas: CanvasLike) => void) | null = null;

	register(mode: CanvasMode): () => void {
		this.modes.set(mode.id, mode);
		return () => {
			if (this.modes.get(mode.id) === mode) this.modes.delete(mode.id);
		};
	}

	has(id: string): boolean {
		return this.modes.has(id);
	}

	/** The modes open on a canvas, the ones underneath first. */
	read(canvas: CanvasLike): StoredMode[] {
		const out: (StoredMode & { rank: number })[] = [];
		for (const m of this.modes.values()) {
			try {
				const state = m.state(canvas);
				if (state) out.push({ id: m.id, state, rank: m.rank });
			} catch (e) {
				logError(`view memory: reading ${m.id}`, e);
			}
		}
		return out.sort((a, b) => a.rank - b.rank).map(({ id, state }) => ({ id, state }));
	}

	/** Opens what was kept; a mode already open stays as it is. */
	open(canvas: CanvasLike, kept: readonly StoredMode[]): void {
		for (const { id, state } of kept) {
			const mode = this.modes.get(id);
			if (!mode) continue;
			try {
				if (!mode.state(canvas)) mode.open(canvas, state);
			} catch (e) {
				logError(`view memory: opening ${id}`, e);
			}
		}
	}

	changed(canvas: CanvasLike): void {
		this.onChange?.(canvas);
	}
}

export const canvasModes = new CanvasModes();

/** Kept modes as read from storage: only what has the right shape. */
export function readModes(raw: unknown): StoredMode[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((m) => {
		const { id, state } = (m ?? {}) as Partial<StoredMode>;
		return typeof id === "string" && id && state && typeof state === "object" && !Array.isArray(state) ? [{ id, state }] : [];
	});
}

export const numberIn = (v: unknown, min = -1e9, max = 1e9): number | null => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);
export const textIn = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
