// Backups: pure helpers (names, records, pruning). Unit-tested; no Obsidian API here.

/** Why a backup was made. */
export type BackupReason = "manual" | "before-note-update" | "before-export" | "before-restore" | "before-convert" | "daily";

export const BACKUP_REASONS: readonly BackupReason[] = ["manual", "before-note-update", "before-export", "before-restore", "before-convert", "daily"];

/** One file's backup: its path and its whole text at that moment. */
export interface FileBackup {
	version: 1;
	kind: "file";
	path: string;
	created: string;
	reason: BackupReason;
	content: string;
}

/** A backup of many files at once (canvases and the plugin's data files). */
export interface FullBackup {
	version: 1;
	kind: "full";
	created: string;
	reason: BackupReason;
	files: Record<string, string>;
}

/** The folder name (inside the plugin's files folder) that holds every backup. */
export const BACKUPS_FOLDER = "Backups";

/** FNV-1a, 32 bit, as 8 hex digits (the same hash the Markdown data files use). */
export function hash(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, "0");
}

/** The folder name for one file's backups: its name, plus a hash of its path (same names in different folders don't clash). */
export function fileSlug(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1).replace(/[\\/:*?"<>|#^[\]]/g, "_");
	return `${name} ${hash(path)}`;
}

const pad = (n: number, size = 2) => String(n).padStart(size, "0");

/**
 * "2026-12-01 17-52-03-120 manual.json": sorts by time as text, readable in a file list.
 * Compressed copies end in ".json.gz" (gzip, so any archive tool opens them too).
 */
export function backupFileName(date: Date, reason: BackupReason, compressed = false): string {
	const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
	return `${stamp} ${reason}.json${compressed ? ".gz" : ""}`;
}

/** Whether a backup file is compressed. */
export const isCompressed = (name: string): boolean => name.endsWith(".json.gz");

/** The time and reason a backup file name stands for, or null for a file that is not one. */
export function parseBackupFileName(name: string): { time: number; reason: BackupReason } | null {
	const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-(\d{2})-(\d{3}) ([a-z-]+)\.json(?:\.gz)?$/.exec(name);
	if (!m) return null;
	const reason = m[8] as BackupReason;
	if (!BACKUP_REASONS.includes(reason)) return null;
	const time = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])).getTime();
	return Number.isFinite(time) ? { time, reason } : null;
}

/** File names to delete so that only the newest `keep` backups stay (names that are not backups are left alone). */
export function namesToPrune(names: readonly string[], keep: number): string[] {
	const backups = names.filter((n) => parseBackupFileName(n)).sort().reverse();
	return backups.slice(Math.max(0, Math.round(keep)));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A file backup read back from its JSON, or null when it is damaged. */
export function readFileBackup(raw: unknown): FileBackup | null {
	if (!isPlainObject(raw) || raw.version !== 1 || raw.kind !== "file") return null;
	if (typeof raw.path !== "string" || typeof raw.created !== "string" || typeof raw.content !== "string") return null;
	const reason = BACKUP_REASONS.includes(raw.reason as BackupReason) ? (raw.reason as BackupReason) : "manual";
	return { version: 1, kind: "file", path: raw.path, created: raw.created, reason, content: raw.content };
}

/** A full backup read back from its JSON, or null when it is damaged (damaged entries are left out). */
export function readFullBackup(raw: unknown): FullBackup | null {
	if (!isPlainObject(raw) || raw.version !== 1 || raw.kind !== "full" || typeof raw.created !== "string" || !isPlainObject(raw.files)) return null;
	const files: Record<string, string> = {};
	for (const [path, content] of Object.entries(raw.files)) if (typeof content === "string" && path) files[path] = content;
	const reason = BACKUP_REASONS.includes(raw.reason as BackupReason) ? (raw.reason as BackupReason) : "manual";
	return { version: 1, kind: "full", created: raw.created, reason, files };
}

/** Whether a file belongs in a full backup: canvases anywhere, and the plugin's own data files (not backups, not tutorials). */
export function inFullBackup(path: string, extension: string, filesFolder: string, tutorialsFolder: string): boolean {
	const folder = filesFolder.replace(/\/+$/, "");
	if (folder && (path === `${folder}/${BACKUPS_FOLDER}` || path.startsWith(`${folder}/${BACKUPS_FOLDER}/`))) return false;
	if (tutorialsFolder && path.startsWith(`${tutorialsFolder}/`)) return false;
	if (extension === "canvas") return true;
	// The plugin's data files: separate data of Markdown notes, drawings, review records…
	return !!folder && path.startsWith(`${folder}/`) && (extension === "json" || extension === "md" || extension === "svg");
}

/** Newer than `hours` ago? (for "once a day"). */
export function isRecent(last: number | null, now: number, hours: number): boolean {
	return last !== null && now - last < hours * 3600_000;
}

/** A size in bytes for people: "850 KB", "12.4 MB". */
export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	const mb = bytes / (1024 * 1024);
	return mb < 100 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}

/** The plugin's id (its folder in the vault's config folder). */
export const PLUGIN_ID = "overpoweredcanvas-lyndilsaid-extension";
/** The key of the plugin's own settings (data.json) in a full backup: not a vault path. */
export const SETTINGS_ENTRY = "<plugin settings>";

/**
 * Puts each card back on the page it had in a backup (16 Dec 16:43: cards and drawings of other
 * pages had ended up on the page shown). Only the page of cards found in both changes: where they
 * are, their text and everything made since stay as they are. Null when the text can't be read.
 */
export function pagesFromBackup(current: string, backup: string): { text: string; count: number } | null {
	let now: { nodes?: { id?: string; "x-opc"?: Record<string, unknown> }[] };
	let old: { nodes?: { id?: string; "x-opc"?: Record<string, unknown> }[] };
	try {
		now = JSON.parse(current);
		old = JSON.parse(backup);
	} catch {
		return null;
	}
	if (!Array.isArray(now.nodes) || !Array.isArray(old.nodes)) return null;
	const was = new Map<string, string>();
	for (const n of old.nodes) if (typeof n.id === "string") was.set(n.id, typeof n["x-opc"]?.page === "string" ? (n["x-opc"].page as string) : "");
	let count = 0;
	for (const n of now.nodes) {
		if (typeof n.id !== "string" || !was.has(n.id)) continue;
		const page = was.get(n.id)!;
		const cur = typeof n["x-opc"]?.page === "string" ? (n["x-opc"].page as string) : "";
		if (page === cur) continue;
		const x = { ...(n["x-opc"] ?? { v: 1 }) };
		if (page) x.page = page;
		else delete x.page;
		n["x-opc"] = x;
		count++;
	}
	return { text: JSON.stringify(now, null, "\t"), count };
}
