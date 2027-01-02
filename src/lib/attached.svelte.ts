// What a utility screen tells the pill: the records the user dragged onto it, and
// which screen is open. Both go with the next recording, so the model knows what
// "this" means and which utility the memo most likely belongs to.
import type { ItemType } from './items.ts';
import type { ShareDraft } from './shares.ts';

export interface AttachedItem {
	id: string;
	title: string;
}

/** A split being filled in on screen, which the next recording describes. */
export interface SplitTarget {
	/** What the chip on the pill calls it. It stays on this device. */
	label: string;
	/** The whole bill, or null for a split that covers every bill of a payee. */
	bill: number | null;
	/** The split as it is now, so "add Ravi too" works. */
	drafts: ShareDraft[];
	/** Called when the recording is sent, then with what came of it. */
	onsend: () => void;
	onresult: (result: { heard: string; drafts: ShareDraft[] } | { problem: string }) => void;
}

class Attached {
	/** The split the next recording is about, instead of a memo. */
	split = $state.raw<SplitTarget | null>(null);
	/** Records dragged onto the pill. They stay until a recording with them is sent. */
	items = $state<AttachedItem[]>([]);
	/** The utility screen that is open, by its record type. */
	screen = $state<ItemType | null>(null);
	/** Whether a drag is over the pill right now, so the pill can light up. */
	hovering = $state(false);

	/** The pill element. Set by the pill. */
	pill: HTMLElement | null = null;
	/** Starts a tap-style recording, unless one is already going. Set by the pill. */
	record: (() => void) | null = null;

	/** Whether a point on the screen is over the pill, with some slack for fingers. */
	isOverPill(x: number, y: number): boolean {
		const rect = this.pill?.getBoundingClientRect();
		if (!rect) return false;
		const slack = 24;
		return (
			x >= rect.left - slack &&
			x <= rect.right + slack &&
			y >= rect.top - slack &&
			y <= rect.bottom + slack
		);
	}

	/** Attaches records to the pill and starts recording about them. */
	drop(items: AttachedItem[]): void {
		this.hovering = false;
		if (items.length === 0) return;
		this.split = null;
		this.items = items;
		this.record?.();
	}

	/** Starts recording a description of a split. */
	describe(split: SplitTarget): void {
		this.split = split;
		this.record?.();
	}
}

export const attached = new Attached();
