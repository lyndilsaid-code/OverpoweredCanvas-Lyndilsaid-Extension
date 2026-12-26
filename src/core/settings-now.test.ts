import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleManager } from "./module-manager";
import type { AnyModule, ModuleContext } from "./module";

// 24 and 26 Dec: icons and view one step apart (level colors shown, their icon off). A setting
// changed by a tap came into force only once the file was written, after the icons were drawn.
describe("a changed setting is in force at once", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("before it is written, and two changes in a row both stay", async () => {
		vi.stubGlobal("document", { body: { addClass: () => {}, removeClass: () => {} } });
		let ctx: ModuleContext<{ a: boolean; b: number }> | undefined;
		const def = { id: "x", name: "x", description: "x", group: "extension", defaultEnabled: true, defaultSettings: { a: false, b: 0 }, enable: (c: typeof ctx) => void (ctx = c) } as unknown as AnyModule;
		let written: () => void = () => {};
		const slow = () => new Promise<void>((done) => (written = done));
		const host = { app: {}, settings: { modules: {} }, t: () => (k: string) => k, saveSettings: slow, patcher: { list: () => [] }, tracker: { openCanvases: () => [] }, events: { emit: () => {} } };
		const manager = new ModuleManager(host as never, [def]);
		await manager.startAll();
		expect(ctx).toBeDefined();
		const heard: unknown[] = [];
		ctx!.onSettingsChange((next) => heard.push({ ...next }));
		const first = ctx!.updateSettings({ a: true });
		expect(ctx!.settings.a).toBe(true);
		written();
		await first;
		expect(heard).toEqual([{ a: true, b: 0 }]);
		const one = ctx!.updateSettings({ a: false });
		const endOne = written;
		const two = ctx!.updateSettings({ b: 2 });
		endOne();
		written();
		await Promise.all([one, two]);
		expect(ctx!.settings).toEqual({ a: false, b: 2 });
	});
});
