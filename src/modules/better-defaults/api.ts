import type { CanvasNodeLike } from "../../internals/types";

/** What other modules can ask of the better-defaults module while it is on. */
export interface BetterDefaultsApi {
	/**
	 * Gives `node` the "How new cards look" settings where nothing set its look yet. The module does
	 * this by itself for empty new cards; a module that makes cards with text already in them (a
	 * drop from the drawer) asks for it.
	 */
	styleNew(node: CanvasNodeLike): void;
}

/** Set while the better-defaults module is enabled. */
export const betterDefaultsHost: { api: BetterDefaultsApi | null } = { api: null };
