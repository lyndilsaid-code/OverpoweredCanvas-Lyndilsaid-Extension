import type { TFile } from "obsidian";
import type { BackupReason } from "./logic";

/** What other modules (and tutorials) can ask of the Backups module while it is on. */
export interface BackupsApi {
	/**
	 * Saves a copy of `file` (its text on disk, or `content` when given: an open canvas may hold
	 * changes not saved yet). Resolves to false when the copy could not be written: the caller
	 * must then leave the file as it is.
	 */
	snapshot(file: TFile, reason: BackupReason, content?: string): Promise<boolean>;
	/** Deletes every backup of a file (tutorial practice files when the tutorial ends). */
	forget(path: string): Promise<void>;
}

/** Set while the Backups module is enabled. */
export const backupsHost: { api: BackupsApi | null } = { api: null };
