import { describe, expect, it } from "vitest";
import { backupFileName, fileSlug, formatSize, inFullBackup, isRecent, namesToPrune, parseBackupFileName, readFileBackup, readFullBackup } from "./logic";

describe("backup file names", () => {
	it("round-trip time and reason, and sort by time", () => {
		const a = new Date(2026, 11, 1, 9, 5, 3, 7);
		const b = new Date(2026, 11, 1, 17, 52, 3, 120);
		const na = backupFileName(a, "manual");
		const nb = backupFileName(b, "before-note-update");
		expect(na).toBe("2026-12-01 09-05-03-007 manual.json");
		expect(parseBackupFileName(nb)).toEqual({ time: b.getTime(), reason: "before-note-update" });
		expect([nb, na].sort()).toEqual([na, nb]);
		const gz = backupFileName(b, "daily", true);
		expect(gz).toBe("2026-12-01 17-52-03-120 daily.json.gz");
		expect(parseBackupFileName(gz)).toEqual({ time: b.getTime(), reason: "daily" });
	});
	it("ignore other files", () => {
		expect(parseBackupFileName("notes.json")).toBeNull();
		expect(parseBackupFileName("2026-12-01 09-05-03-007 unknown.json")).toBeNull();
	});
	it("keep the newest backups only", () => {
		const names = [1, 2, 3, 4].map((h) => backupFileName(new Date(2026, 0, 1, h), "manual"));
		expect(namesToPrune([...names, "readme.md"], 2)).toEqual([names[1], names[0]]);
		expect(namesToPrune(names, 10)).toEqual([]);
	});
	it("give files of the same name in different folders their own folder", () => {
		expect(fileSlug("A/Kidney.canvas")).not.toBe(fileSlug("B/Kidney.canvas"));
		expect(fileSlug("A/Kid:ney.canvas")).toMatch(/^Kid_ney\.canvas [0-9a-f]{8}$/);
	});
});

describe("backup records", () => {
	it("read valid records and refuse damaged ones", () => {
		const file = { version: 1, kind: "file", path: "a.canvas", created: "2026-12-01T10:00:00.000Z", reason: "manual", content: "{}" };
		expect(readFileBackup(file)).toEqual(file);
		expect(readFileBackup({ ...file, content: 3 })).toBeNull();
		expect(readFileBackup(null)).toBeNull();
		const full = { version: 1, kind: "full", created: "2026-12-01T10:00:00.000Z", reason: "daily", files: { "a.canvas": "{}", bad: 1 } };
		expect(readFullBackup(full)?.files).toEqual({ "a.canvas": "{}" });
		expect(readFullBackup({ ...full, files: [] })).toBeNull();
	});
});

describe("what a full backup holds", () => {
	const data = "Overpowered Canvas data";
	const tut = `${data}/Tutorials`;
	it("canvases and the plugin's data files, not backups or tutorials", () => {
		expect(inFullBackup("Maps/Kidney.canvas", "canvas", data, tut)).toBe(true);
		expect(inFullBackup(`${data}/Kidney 1234abcd.json`, "json", data, tut)).toBe(true);
		expect(inFullBackup(`${data}/Backups/Full/x.json`, "json", data, tut)).toBe(false);
		expect(inFullBackup(`${tut}/basics/board.canvas`, "canvas", data, tut)).toBe(false);
		expect(inFullBackup("Notes/plain.md", "md", data, tut)).toBe(false);
	});
	it("once a day", () => {
		expect(isRecent(null, 10, 24)).toBe(false);
		expect(isRecent(0, 23 * 3600_000, 24)).toBe(true);
		expect(isRecent(0, 25 * 3600_000, 24)).toBe(false);
	});
});

describe("space used", () => {
	it("reads in B, KB and MB", () => {
		expect(formatSize(512)).toBe("512 B");
		expect(formatSize(850 * 1024)).toBe("850 KB");
		expect(formatSize(12.44 * 1024 * 1024)).toBe("12.4 MB");
		expect(formatSize(250 * 1024 * 1024)).toBe("250 MB");
	});
});

describe("pagesFromBackup (16 Dec 16:43)", () => {
	it("puts each card back on its page, keeps where it is and what is new", async () => {
		const { pagesFromBackup } = await import("./logic");
		const old = JSON.stringify({ nodes: [{ id: "a", x: 0, "x-opc": { v: 1, page: "p1" } }, { id: "b", x: 0 }, { id: "c", x: 0, "x-opc": { v: 1, page: "p2" } }], edges: [] });
		const now = JSON.stringify({ nodes: [{ id: "a", x: 50, "x-opc": { v: 1, page: "p2" } }, { id: "b", x: 0, "x-opc": { v: 1, page: "p2" } }, { id: "c", x: 0, "x-opc": { v: 1, page: "p2", kind: "ink" } }, { id: "new", x: 9, "x-opc": { v: 1, page: "p2" } }], edges: [] });
		const r = pagesFromBackup(now, old)!;
		expect(r.count).toBe(2);
		const nodes = JSON.parse(r.text).nodes;
		expect(nodes[0]).toMatchObject({ id: "a", x: 50, "x-opc": { page: "p1" } });
		expect(nodes[1]["x-opc"].page).toBeUndefined();
		expect(nodes[2]["x-opc"]).toEqual({ v: 1, page: "p2", kind: "ink" });
		expect(nodes[3]["x-opc"].page).toBe("p2");
		expect(pagesFromBackup("x", old)).toBeNull();
	});
});
