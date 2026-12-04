/** Settings of the home screen (Lyndilsaid Extension). */
export type HomeSort = "name" | "modified";

export interface HomeSettings {
	/** The home screen opens when Obsidian starts. */
	atStartup: boolean;
	/** A new empty tab shows the home screen instead of Obsidian's empty page. */
	newTabs: boolean;
	/** Width of a tile in the notes, in pixels. */
	tileSize: number;
	/** Order of the notes and folders. */
	sort: HomeSort;
	/** Notes show their first lines on their tile. */
	preview: boolean;
	/** Obsidian's own "New note" / "New canvas" create the file in the folder shown in the home screen, when it is the open tab. */
	newHere: boolean;
}

export const TILE_MIN = 110;
export const TILE_MAX = 420;

export const HOME_DEFAULTS: HomeSettings = {
	atStartup: true,
	newTabs: true,
	tileSize: 180,
	sort: "name",
	preview: true,
	newHere: true,
};

export function sanitizeHome(raw: unknown, defaults: HomeSettings): HomeSettings {
	const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	const bool = (k: keyof HomeSettings) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (defaults[k] as boolean));
	const size = typeof r.tileSize === "number" && Number.isFinite(r.tileSize) ? Math.round(Math.min(TILE_MAX, Math.max(TILE_MIN, r.tileSize))) : defaults.tileSize;
	return {
		atStartup: bool("atStartup"),
		newTabs: bool("newTabs"),
		tileSize: size,
		sort: r.sort === "modified" || r.sort === "name" ? r.sort : defaults.sort,
		preview: bool("preview"),
		newHere: bool("newHere"),
	};
}
