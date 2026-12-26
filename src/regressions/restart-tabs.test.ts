/** R9 · tabs of ours survive a restart (15 Dec readers closed; 24 Dec: enhanced Markdown notes closed, tabs coming back empty). */
import { describe, expect, it } from "vitest";
import { VIEW_TYPES } from "../core/view-types";
import { ViewGate, WaitingView } from "../core/view-gate";

/** Obsidian's order: plugins load, the saved tabs are restored, then the layout is ready. */
function fakeObsidian() {
	const registry = new Map<string, (leaf: any) => any>();
	const leaves: any[] = [];
	const app = { workspace: { iterateAllLeaves: (cb: (l: any) => void) => leaves.forEach(cb) } };
	const plugin: any = { app, registerView: (type: string, make: (leaf: any) => any) => registry.set(type, make) };
	const restore = async (saved: { type: string; state: Record<string, unknown> }) => {
		const leaf: any = {
			view: null,
			getViewState() {
				return { type: this.view?.getViewType?.() ?? "empty", state: this.view?.getState?.() ?? {} };
			},
			// As Obsidian does it: a tab whose view already has this type keeps that view and only gets the state.
			async setViewState(s: { type: string; state: Record<string, unknown> }) {
				if (this.view?.getViewType() === s.type) return void (await this.view.setState?.(s.state, {}));
				const make = registry.get(s.type);
				// A type nobody registered: the tab comes back empty, its state is lost.
				this.view = make ? make(this) : { getViewType: () => "empty", getState: () => ({}) };
				await this.view.setState?.(s.state, {});
				await this.view.onOpen?.();
			},
			async open(view: any) {
				this.view = view;
				await view.onOpen?.();
				return view;
			},
		};
		leaves.push(leaf);
		await leaf.setViewState(saved);
		return leaf;
	};
	return { plugin, restore, leaves };
}

function realView(type: string) {
	return (leaf: any) => ({ leaf, state: {} as Record<string, unknown>, getViewType: () => type, setState(s: Record<string, unknown>) { this.state = { ...s }; }, getState() { return this.state; } });
}

describe("R9 · tabs of ours survive a restart (2nd report, 24 Dec)", () => {
	it("a reader and an enhanced Markdown note restored before the modules start keep their file and get the real view", async () => {
		const o = fakeObsidian();
		const gate = new ViewGate(o.plugin, () => ({ waiting: "…", off: "off" }));
		gate.preregister(VIEW_TYPES);
		(WaitingView.prototype as any).contentEl ??= { empty() {}, createDiv() {} };
		const reader = await o.restore({ type: "opc-reader", state: { file: "Books/Anatomy.pdf", page: 40 } });
		const smd = await o.restore({ type: "opc-super-md", state: { file: "Notes/Litiasi urinaria.md" } });
		// Saved meanwhile: the layout still holds both.
		expect(reader.getViewState()).toEqual({ type: "opc-reader", state: { file: "Books/Anatomy.pdf", page: 40 } });
		expect(smd.getViewState().state.file).toBe("Notes/Litiasi urinaria.md");
		// Layout ready: the modules start.
		gate.open("opc-reader", realView("opc-reader") as never);
		gate.open("opc-super-md", realView("opc-super-md") as never);
		await new Promise((r) => setTimeout(r, 0));
		expect(reader.view).not.toBeInstanceOf(WaitingView);
		expect(reader.getViewState()).toEqual({ type: "opc-reader", state: { file: "Books/Anatomy.pdf", page: 40 } });
		expect(smd.getViewState()).toEqual({ type: "opc-super-md", state: { file: "Notes/Litiasi urinaria.md" } });
		expect(o.leaves.length).toBe(2);
	});

	it("every tab type a module registers is known at load", async () => {
		const fs: any = await import("node:" + "fs");
		const { readFileSync, readdirSync, statSync } = fs;
		const join = (...p: string[]) => p.join("/");
		const found = new Set<string>();
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) walk(p);
				else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) {
					const text = readFileSync(p, "utf8");
					for (const m of text.matchAll(/ctx\.registerView\((\w+)/g)) {
						const def = new RegExp(`${m[1]} = "([^"]+)"`).exec(text) ?? (() => { for (const f of readdirSync(dir)) { const d = new RegExp(`export const ${m[1]} = "([^"]+)"`).exec(readFileSync(join(dir, f), "utf8")); if (d) return d; } return null; })();
						expect(def, `${m[1]} in ${p}`).not.toBeNull();
						found.add(def![1]!);
					}
				}
			}
		};
		walk(decodeURIComponent(new URL("../modules", import.meta.url).pathname));
		expect(found.size).toBeGreaterThan(5);
		for (const type of found) expect(VIEW_TYPES as readonly string[]).toContain(type);
	});
});
