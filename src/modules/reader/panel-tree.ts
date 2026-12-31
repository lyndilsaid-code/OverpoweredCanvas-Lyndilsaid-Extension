/**
 * The order of the saved views (31 Dec): folders, folders in folders, names of one's own. It is kept
 * apart from the views themselves (those of a PDF are in its own file), by their ids. A view that
 * is in no folder stands at the top level, after the ones put in order, as it always did.
 */
export interface PanelFolder {
	id: string;
	name: string;
	/** "" at the top level. */
	parent: string;
	/** Folded: only its name shows. */
	shut?: boolean;
}

export interface PanelPlace {
	id: string;
	folder: string;
}

export interface PanelTree {
	folders: readonly PanelFolder[];
	/** In the order they are shown. */
	places: readonly PanelPlace[];
	/** Names of one's own, by the view's id. */
	names: Readonly<Record<string, string>>;
}

export const NO_TREE: PanelTree = { folders: [], places: [], names: {} };

const text = (v: unknown): v is string => typeof v === "string" && !!v;

export function sanitizeTree(raw: unknown): PanelTree {
	const r = (raw && typeof raw === "object" ? raw : {}) as { folders?: unknown; places?: unknown; names?: unknown };
	const list = (v: unknown) => (Array.isArray(v) ? (v as (Record<string, unknown> | null)[]) : []);
	const seen = new Set<string>();
	const fresh = (id: string) => !seen.has(id) && !!seen.add(id);
	const folders = list(r.folders).flatMap((f): PanelFolder[] => (f && text(f.id) && text(f.name) && fresh(f.id) ? [{ id: f.id, name: f.name, parent: text(f.parent) ? f.parent : "", ...(f.shut === true ? { shut: true } : {}) }] : []));
	seen.clear();
	const known = new Set(folders.map((f) => f.id));
	const places = list(r.places).flatMap((p): PanelPlace[] => (p && text(p.id) && fresh(p.id) ? [{ id: p.id, folder: text(p.folder) && known.has(p.folder) ? p.folder : "" }] : []));
	const names = Object.fromEntries(Object.entries(r.names && typeof r.names === "object" && !Array.isArray(r.names) ? r.names : {}).filter((e): e is [string, string] => text(e[1])));
	const byId = new Map(folders.map((f) => [f.id, f]));
	// A folder in itself (or in one that is gone) comes to the top.
	for (const f of folders) {
		const up = new Set([f.id]);
		for (let at: PanelFolder | undefined = f; at; at = byId.get(at.parent)) {
			if (at.parent && (!byId.has(at.parent) || up.has(at.parent))) at.parent = "";
			up.add(at.parent);
		}
	}
	return { folders, places, names };
}

export type TreeRow<W> = { depth: number } & ({ folder: PanelFolder; count: number } | { view: W });

/** The rows as shown; `views` come in the order of those put nowhere yet. */
export function treeRows<W extends { id: string }>(tree: PanelTree, views: readonly W[]): TreeRow<W>[] {
	const at = new Map(tree.places.map((p, i) => [p.id, { i, folder: p.folder }]));
	const sorted = [...views].sort((a, b) => (at.get(a.id)?.i ?? Infinity) - (at.get(b.id)?.i ?? Infinity) || 0);
	const inside = (folder: string) => sorted.filter((w) => (at.get(w.id)?.folder ?? "") === folder);
	const count = (folder: string): number => inside(folder).length + tree.folders.filter((f) => f.parent === folder).reduce((n, f) => n + count(f.id), 0);
	const rows = (parent: string, depth: number): TreeRow<W>[] => [
		...tree.folders.filter((f) => f.parent === parent).flatMap((f) => [{ depth, folder: f, count: count(f.id) }, ...(f.shut ? [] : rows(f.id, depth + 1))]),
		...inside(parent).map((view) => ({ depth, view })),
	];
	return rows("", 0);
}

/** A folder and every folder in it. */
export function folderAndBelow(tree: PanelTree, id: string): Set<string> {
	const out = new Set([id]);
	for (let n = 0; n !== out.size; ) {
		n = out.size;
		for (const f of tree.folders) if (out.has(f.parent)) out.add(f.id);
	}
	return out;
}

/**
 * Puts a view in a folder: before another view of it, at its end (`"last"`), or just in it. Views
 * put nowhere yet get their place only when the order among them is being chosen; `order` is the
 * ids as shown now.
 */
export function placeView(tree: PanelTree, order: readonly string[], id: string, folder: string, before: string | "last" | null = null): PanelTree {
	const all = [...tree.places];
	if (before !== null && !folder) for (const o of order) if (!all.some((p) => p.id === o)) all.push({ id: o, folder: "" });
	const rest = all.filter((p) => p.id !== id);
	// Out of the folders, in no chosen place: where it would stand by itself.
	if (!folder && before === null) return { ...tree, places: rest };
	const i = rest.findIndex((p) => p.id === before);
	rest.splice(i >= 0 ? i : rest.length, 0, { id, folder });
	return { ...tree, places: rest };
}

/** Puts a folder in another ("" = the top), before a sister or last; into itself it does not go. */
export function placeFolder(tree: PanelTree, id: string, parent: string, before = ""): PanelTree {
	const own = tree.folders.find((f) => f.id === id);
	if (!own || folderAndBelow(tree, id).has(parent) || before === id) return tree;
	const rest = tree.folders.filter((f) => f.id !== id);
	const i = before ? rest.findIndex((f) => f.id === before) : -1;
	rest.splice(i >= 0 ? i : rest.length, 0, { ...own, parent });
	return { ...tree, folders: rest };
}

/** Takes a folder away; what was in it goes to the one it was in. */
export function dropFolder(tree: PanelTree, id: string): PanelTree {
	const parent = tree.folders.find((f) => f.id === id)?.parent ?? "";
	return {
		...tree,
		folders: tree.folders.filter((f) => f.id !== id).map((f) => (f.parent === id ? { ...f, parent } : f)),
		places: tree.places.map((p) => (p.folder === id ? { ...p, folder: parent } : p)),
	};
}

/** A name of one's own for a view ("" = its usual one). */
export function nameView(tree: PanelTree, id: string, name: string): PanelTree {
	const { [id]: _was, ...names } = tree.names;
	return { ...tree, names: name ? { ...names, [id]: name } : names };
}

/** Forgets a view that was deleted. */
export const forgetView = (tree: PanelTree, id: string): PanelTree => ({ ...nameView(tree, id, ""), places: tree.places.filter((p) => p.id !== id) });
