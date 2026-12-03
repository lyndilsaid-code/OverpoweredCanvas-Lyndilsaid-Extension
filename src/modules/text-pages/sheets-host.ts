/**
 * The A4 sheets setting, for other modules: notes with pages show their page as A4 sheets too
 * (in reading view) when it is on. Set by the Text pages module while it is enabled.
 */
export const sheetsHost: {
	/** The Text pages module is on (its sheets' styles exist). */
	enabled: boolean;
	/** A4 sheets are on. */
	on: boolean;
	/** Turns A4 sheets on or off. */
	toggle: () => void;
	/** Called when `on` changes. */
	readonly listeners: Set<() => void>;
} = { enabled: false, on: false, toggle: () => {}, listeners: new Set() };
