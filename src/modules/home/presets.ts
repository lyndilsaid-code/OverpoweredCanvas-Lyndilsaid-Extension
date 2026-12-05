/**
 * Presets of the home screen: named lists of notes and folders that open together as tabs, in
 * order. Presets sit in folders of presets (any depth). A folder of presets only holds presets; a
 * folder *entry* inside a preset is a vault folder whose notes all open. Pure helpers, no Obsidian.
 */

export interface PresetFolder {
	kind: "folder";
	id: string;
	name: string;
	items: PresetNode[];
}

export interface Preset {
	kind: "preset";
	id: string;
	name: string;
	/** Vault paths (files or folders), in the order they open. */
	entries: string[];
}

export type PresetNode = PresetFolder | Preset;

const MAX_DEPTH = 12;

function movedPath(p: string, oldPath: string, path: string): string {
	if (p === oldPath) return path;
	return p.startsWith(`${oldPath}/`) ? `${path}${p.slice(oldPath.length)}` : p;
}

export function newId(): string {
	return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** The tree as saved, with anything malformed dropped (entries keep every non-empty path). */
export function sanitizePresets(raw: unknown, depth = 0): PresetNode[] {
	if (!Array.isArray(raw) || depth > MAX_DEPTH) return [];
	const out: PresetNode[] = [];
	const seen = new Set<string>();
	for (const r of raw) {
		if (!r || typeof r !== "object") continue;
		const o = r as Record<string, unknown>;
		const id = typeof o.id === "string" && o.id && !seen.has(o.id) ? o.id : newId();
		seen.add(id);
		const name = typeof o.name === "string" && o.name.trim() ? o.name : "?";
		if (o.kind === "folder") out.push({ kind: "folder", id, name, items: sanitizePresets(o.items, depth + 1) });
		else if (o.kind === "preset") out.push({ kind: "preset", id, name, entries: Array.isArray(o.entries) ? o.entries.filter((e): e is string => typeof e === "string" && e.length > 0) : [] });
	}
	return out;
}

/** The node with `id`, with its parent folder (null at the top). */
export function findNode(tree: readonly PresetNode[], id: string, parent: PresetFolder | null = null): { node: PresetNode; parent: PresetFolder | null } | null {
	for (const n of tree) {
		if (n.id === id) return { node: n, parent };
		if (n.kind === "folder") {
			const hit = findNode(n.items, id, n);
			if (hit) return hit;
		}
	}
	return null;
}

/** The items of the folder `id` ("" = the top). */
export function itemsOf(tree: readonly PresetNode[], id: string): readonly PresetNode[] {
	if (!id) return tree;
	const hit = findNode(tree, id);
	return hit?.node.kind === "folder" ? hit.node.items : [];
}

/** Folders from the top down to `id` (empty at the top, or for an unknown id). */
export function trail(tree: readonly PresetNode[], id: string): PresetFolder[] {
	const walk = (list: readonly PresetNode[], path: PresetFolder[]): PresetFolder[] | null => {
		for (const n of list) {
			if (n.kind !== "folder") continue;
			if (n.id === id) return [...path, n];
			const deeper = walk(n.items, [...path, n]);
			if (deeper) return deeper;
		}
		return null;
	};
	return id ? (walk(tree, []) ?? []) : [];
}

/** Every preset with its place, "Folder / Sub / Name", in tree order. */
export function allPresets(tree: readonly PresetNode[], prefix = ""): { preset: Preset; label: string }[] {
	const out: { preset: Preset; label: string }[] = [];
	for (const n of tree) {
		const label = prefix ? `${prefix} / ${n.name}` : n.name;
		if (n.kind === "preset") out.push({ preset: n, label });
		else out.push(...allPresets(n.items, label));
	}
	return out;
}

/** Every folder of presets with its place, the top first (id ""). */
export function allFolders(tree: readonly PresetNode[], top: string, prefix = ""): { id: string; label: string }[] {
	const out = prefix ? [] : [{ id: "", label: top }];
	for (const n of tree) {
		if (n.kind !== "folder") continue;
		const label = prefix ? `${prefix} / ${n.name}` : n.name;
		out.push({ id: n.id, label }, ...allFolders(n.items, top, label));
	}
	return out;
}

function clone(tree: readonly PresetNode[]): PresetNode[] {
	return JSON.parse(JSON.stringify(tree)) as PresetNode[];
}

/** A copy of the tree with `node` added at the end of the folder `into` ("" = the top). */
export function addNode(tree: readonly PresetNode[], node: PresetNode, into: string): PresetNode[] {
	const next = clone(tree);
	const hit = into ? findNode(next, into) : null;
	if (hit?.node.kind === "folder") hit.node.items.push(node);
	else next.push(node);
	return next;
}

/** A copy of the tree without the node `id` (a folder goes with all it holds). */
export function removeNode(tree: readonly PresetNode[], id: string): PresetNode[] {
	const drop = (list: PresetNode[]): PresetNode[] => list.filter((n) => n.id !== id).map((n) => (n.kind === "folder" ? { ...n, items: drop(n.items) } : n));
	return drop(clone(tree));
}

/** A copy of the tree with the node `id` changed by `fn`. */
export function editNode(tree: readonly PresetNode[], id: string, fn: (n: PresetNode) => void): PresetNode[] {
	const next = clone(tree);
	const hit = findNode(next, id);
	if (hit) fn(hit.node);
	return next;
}

/** A copy of the tree with the node `id` moved to the end of the folder `into`; null when it can't go there (into itself). */
export function moveNode(tree: readonly PresetNode[], id: string, into: string): PresetNode[] | null {
	const hit = findNode(tree, id);
	if (!hit) return null;
	if (into && (into === id || (hit.node.kind === "folder" && !!findNode(hit.node.items, into)))) return null;
	return addNode(removeNode(tree, id), clone([hit.node])[0]!, into);
}

/** Moves one entry of a list by `by` places (kept inside the list). */
export function shift<T>(list: readonly T[], index: number, by: number): T[] {
	const next = [...list];
	const to = Math.max(0, Math.min(next.length - 1, index + by));
	if (index < 0 || index >= next.length || to === index) return next;
	const [item] = next.splice(index, 1);
	next.splice(to, 0, item!);
	return next;
}

/** Entries after `oldPath` became `path` (a folder takes what is inside along); null when nothing changed. */
export function presetsAfterRename(tree: readonly PresetNode[], oldPath: string, path: string): PresetNode[] | null {
	let changed = false;
	const walk = (list: readonly PresetNode[]): PresetNode[] =>
		list.map((n) => {
			if (n.kind === "folder") return { ...n, items: walk(n.items) };
			const entries = n.entries.map((e) => {
				const m = movedPath(e, oldPath, path);
				if (m !== e) changed = true;
				return m;
			});
			return { ...n, entries };
		});
	const next = walk(tree);
	return changed ? next : null;
}

/** The files a preset opens, in order: a folder entry gives its files (sorted, folders below last), each file once. */
export function expandEntries(entries: readonly string[], filesIn: (folder: string) => string[] | null): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const e of entries) {
		const inside = filesIn(e);
		for (const p of inside ?? [e]) {
			if (seen.has(p)) continue;
			seen.add(p);
			out.push(p);
		}
	}
	return out;
}
