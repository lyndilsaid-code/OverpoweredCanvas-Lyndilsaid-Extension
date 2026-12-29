/** The options of "One card at a time", in one panel opened from the map's bar. */
import type { ModuleContext } from "../../core/module";
import { optionsPanel } from "../../ui/options-panel";
import { WALK_LIMITS, type WalkOptions } from "./walk";

type T = ModuleContext<object>["t"];
type Key = Parameters<T>[0];

export interface WalkPanelHost {
	t: T;
	options(): WalkOptions;
	set(patch: Partial<WalkOptions>): void;
	/** Cards round the one in hand put by hand (null: none, or a read-only board): all back to their own places. */
	putBack: (() => void) | null;
	close(): void;
}

export function renderWalkPanel(el: HTMLElement, host: WalkPanelHost): void {
	const { t } = host;
	const o = host.options();
	const k = (key: string) => t(`infiniteMap.walk.${key}` as Key);
	const panel = optionsPanel(el, { title: k("options"), closeLabel: k("close"), close: () => host.close() });
	const slider = (id: keyof typeof WALK_LIMITS, unit: string, zero?: string) =>
		panel.slider({ id, label: k(id), min: WALK_LIMITS[id][0], max: WALK_LIMITS[id][1], step: id === "rest" ? 1 : 5, value: o[id], show: (v) => (v === 0 && zero ? zero : `${v}${unit}`), change: (v) => host.set({ [id]: v }) });
	panel.title(k("places"), k("places.info"));
	panel.choices([
		{ id: "places-map", icon: "map", label: k("places.map"), on: o.places === "map", run: () => host.set({ places: "map" }) },
		{ id: "places-near", icon: "sun", label: k("places.near"), on: o.places === "near", run: () => host.set({ places: "near" }) },
	]);
	if (o.places === "map") slider("rest", "%", k("rest.none"));
	panel.title(k("cards"));
	slider("size", "%");
	slider("gap", " px");
	panel.choices([
		{ id: "grand", icon: "network", label: k("grand"), on: o.grand, run: () => host.set({ grand: !o.grand }) },
		{ id: "zoom", icon: "zoom-in", label: k("zoom"), on: o.zoom, run: () => host.set({ zoom: !o.zoom }) },
	]);
	if (host.putBack) panel.choices([{ id: "put-back", icon: "rotate-ccw", label: k("putBack"), on: false, run: host.putBack }]);
	panel.done();
}
