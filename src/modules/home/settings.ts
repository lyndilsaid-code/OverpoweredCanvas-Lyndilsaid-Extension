/** Settings of the home screen (Lyndilsaid Extension). */
import { sanitizePresets, type PresetNode } from "./presets";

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
	/** A folder's tile shows what is inside it, or only its name. */
	folderLook: "contents" | "name";
	/** Folders side by side get different colors by themselves. */
	autoColors: boolean;
	/** Colors chosen for folders, by path (they win over the automatic ones). */
	folderColors: Record<string, string>;
	/** Files and folders pinned to the start page, by path. */
	favorites: string[];
	/** Files opened last, newest first (kept here so they travel with the vault and its sync). */
	recent: string[];
	/** Presets and their folders. */
	presets: PresetNode[];
	/** The notes show only notes, canvases and their folders (other files are in By file type). */
	notesOnly: boolean;
	/** Folders shown inside the "System" folder of the notes instead of among the others, by path. */
	systemFolders: string[];
}

export const RECENT_MAX = 60;

export const TILE_MIN = 110;
export const TILE_MAX = 420;

export const HOME_DEFAULTS: HomeSettings = {
	atStartup: true,
	newTabs: true,
	tileSize: 180,
	sort: "name",
	preview: true,
	newHere: true,
	folderLook: "contents",
	autoColors: true,
	folderColors: {},
	favorites: [],
	recent: [],
	presets: [],
	systemFolders: [],
	notesOnly: true,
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
		folderLook: r.folderLook === "name" || r.folderLook === "contents" ? r.folderLook : defaults.folderLook,
		autoColors: bool("autoColors"),
		folderColors: colorsOf(r.folderColors, defaults.folderColors),
		// Every pinned path is kept as it is (only non-text values are dropped).
		favorites: paths(r.favorites, defaults.favorites),
		recent: paths(r.recent, defaults.recent).slice(0, RECENT_MAX),
		presets: Array.isArray(r.presets) ? sanitizePresets(r.presets) : [...defaults.presets],
		systemFolders: paths(r.systemFolders, defaults.systemFolders),
		notesOnly: bool("notesOnly"),
	};
}

/** Every path kept as it is (only non-text values are dropped). */
function paths(raw: unknown, fallback: readonly string[]): string[] {
	return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0) : [...fallback];
}

function colorsOf(raw: unknown, fallback: Record<string, string>): Record<string, string> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...fallback };
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (k && typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v)) out[k] = v;
	return out;
}

/** Paths kept in the settings after `oldPath` became `path` (a folder takes what is inside along). */
export function movedPath(p: string, oldPath: string, path: string): string {
	if (p === oldPath) return path;
	return p.startsWith(`${oldPath}/`) ? `${path}${p.slice(oldPath.length)}` : p;
}

/** Folder colors and favorites after a rename or move; null when nothing changed. */
export function afterRename(
	s: Pick<HomeSettings, "folderColors" | "favorites" | "recent" | "systemFolders">,
	oldPath: string,
	path: string,
): Pick<HomeSettings, "folderColors" | "favorites" | "recent" | "systemFolders"> | null {
	let changed = false;
	const folderColors: Record<string, string> = {};
	for (const [k, v] of Object.entries(s.folderColors)) {
		const n = movedPath(k, oldPath, path);
		if (n !== k) changed = true;
		folderColors[n] = v;
	}
	const move = (list: readonly string[]) =>
		list.map((f) => {
			const n = movedPath(f, oldPath, path);
			if (n !== f) changed = true;
			return n;
		});
	const favorites = move(s.favorites);
	const recent = move(s.recent);
	const systemFolders = move(s.systemFolders);
	return changed ? { folderColors, favorites, recent, systemFolders } : null;
}
