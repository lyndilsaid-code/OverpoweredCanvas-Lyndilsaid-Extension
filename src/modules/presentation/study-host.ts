import type { CanvasLike } from "../../internals/types";
import type { Grade } from "../flashcards/schedule";

/** What the flash cards module lends to a view that asks its own cards (null while that module is off). */
export interface StudyApi {
	/** Covers what is marked in a drawn card; `asked`: the card in question, covered as the flash cards are. Returns how many pieces. */
	cover(root: HTMLElement, id: string, asked: boolean): number;
	/** When the card would come back with this answer. */
	when(canvas: CanvasLike, id: string, grade: Grade): string;
	/** Keeps an answer on the card, as the flash cards do. */
	answer(canvas: CanvasLike, id: string, grade: Grade): void;
}

export const studyHost: { api: StudyApi | null } = { api: null };
