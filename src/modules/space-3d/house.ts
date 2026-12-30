/** Rooms in space, the openings between them and the branches that go through them: what the citadel and the furnished rooms share. */
import type { Placed, Vec3 } from "./layout";

export type Cell3 = readonly [number, number, number];
export const AXES = ["x", "y", "z"] as const;

export interface HouseRoom {
	/** The card in its middle. */
	id: string;
	min: Vec3;
	max: Vec3;
}

/** A point a branch goes through, the way it goes there, and the room it goes into. */
export interface Turn3 {
	at: Vec3;
	way: Vec3;
	room: string;
	/** Only a turn inside the room, no window. */
	bend?: true;
}

export interface House extends Placed {
	rooms: Map<string, HouseRoom>;
	/** The windows a branch passes, from the mother's room on (none: the child is in the same room). */
	ways: Map<string, Turn3[]>;
	/** The room each card stands in. */
	roomOf: Map<string, string>;
}
