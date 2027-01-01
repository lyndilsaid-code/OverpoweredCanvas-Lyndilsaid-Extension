/** What letting cards go in another map does (1 Jan): chosen on the panel's bar, kept in the settings. */
export const CARRY_MODES = ["move", "copy", "link", "ask"] as const;
export type CarryMode = (typeof CARRY_MODES)[number];
export const CARRY_ICONS: Record<CarryMode, string> = { move: "scissors", copy: "copy-plus", link: "arrow-left-right", ask: "circle-help" };
export const readCarryMode = (raw: unknown): CarryMode => (CARRY_MODES as readonly unknown[]).includes(raw) ? (raw as CarryMode) : "move";

/** Set while the link-arrows module is on. */
export const carryModeHost: { get: (() => CarryMode) | null; set: (mode: CarryMode) => void; watch: Set<() => void> } = { get: null, set: () => {}, watch: new Set() };
