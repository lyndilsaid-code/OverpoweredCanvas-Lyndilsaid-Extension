/**
 * Flash cards (23 Dec spec, session 13): when a card comes back. Spaced repetition in the SM-2
 * family (as Anki's): four answers, the interval grows by the card's ease when it is known and
 * starts again when it is not. Days are counted locally (a card due "today" is due all day).
 */

/** What is kept on a card (x-opc `flash`). */
export interface FlashState {
	/** The day it is due (local days since 1970). */
	due: number;
	/** Days until it comes back after the last answer. */
	ivl: number;
	/** How much the interval grows when it is known (1.3 or more). */
	ease: number;
	/** Answers in a row that were not "again". */
	reps: number;
	/** Times it was forgotten. */
	lapses: number;
}

export const GRADES = ["again", "hard", "good", "easy"] as const;
export type Grade = (typeof GRADES)[number];

export const START_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_IVL = 3650;

/** Today as a local day number. */
export function today(now = new Date()): number {
	return Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
}

/** A card never answered. */
export function fresh(day: number): FlashState {
	return { due: day, ivl: 0, ease: START_EASE, reps: 0, lapses: 0 };
}

/** The card after an answer on `day`. */
export function schedule(prev: FlashState | undefined, grade: Grade, day: number): FlashState {
	const s = prev ?? fresh(day);
	// Known already today and known again (a deck done again): practice, its day stays.
	if (grade !== "again" && s.ivl > 0 && s.due - s.ivl === day) return s;
	if (grade === "again") return { due: day, ivl: 0, ease: Math.max(MIN_EASE, s.ease - 0.2), reps: 0, lapses: s.lapses + 1 };
	let ivl: number;
	let ease = s.ease;
	if (grade === "hard") {
		ivl = s.reps === 0 ? 1 : Math.max(s.ivl + 1, Math.round(s.ivl * 1.2));
		ease = Math.max(MIN_EASE, ease - 0.15);
	} else if (grade === "good") ivl = s.reps === 0 ? 1 : s.reps === 1 ? 3 : Math.max(s.ivl + 1, Math.round(s.ivl * ease));
	else {
		ivl = s.reps === 0 ? 4 : Math.max(s.ivl + 2, Math.round(s.ivl * ease * 1.3));
		ease += 0.15;
	}
	ivl = Math.min(MAX_IVL, ivl);
	return { due: day + ivl, ivl, ease: Math.round(ease * 100) / 100, reps: s.reps + 1, lapses: s.lapses };
}

/** Due on `day` (a card never answered is due). */
export function isDue(s: FlashState | undefined, day: number): boolean {
	return !s || s.due <= day;
}

/** "Known": answered and not due yet. */
export function isKnown(s: FlashState | undefined, day: number): boolean {
	return !!s && s.reps > 0 && s.due > day;
}
