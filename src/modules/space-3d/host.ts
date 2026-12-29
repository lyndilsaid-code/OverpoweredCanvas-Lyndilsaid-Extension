import type { CanvasLike } from "../../internals/types";
import type { SpaceMode } from "./options";

/** Set by the 3D module while it is on: other views of a map open it from their own bar. */
export const spaceHost: { open: ((canvas: CanvasLike, start: string | null, mode?: SpaceMode) => void) | null } = { open: null };
