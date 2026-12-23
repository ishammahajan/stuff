// The parts of a Pi turn that can be commented on, and the swipe that comments on them.

/** Swiping left this far comments; swiping further dictates the comment. */
const COMMENT_PX = 48;
const DICTATE_PX = 130;
/** Movement before a touch counts as a swipe or a scroll. */
const SLOP_PX = 10;

/**
 * Marks each top-level element of a rendered block as a unit, and each list item at any
 * depth, without the lists inside it. `prefix` keeps the keys of different blocks apart.
 */
export function markUnits(root: HTMLElement, prefix: number): void {
	let count = 0;
	const mark = (element: Element) => {
		if (element.textContent?.trim()) element.setAttribute('data-unit', `${prefix}-${count++}`);
	};
	const isList = (node: Node) => node.nodeName === 'UL' || node.nodeName === 'OL';
	const markList = (list: Element) => {
		for (const item of list.children) {
			// Wraps what is around the nested lists, so that it can move on its own.
			let wrapper: HTMLElement | undefined;
			for (const node of [...item.childNodes]) {
				if (isList(node)) {
					if (wrapper) mark(wrapper);
					wrapper = undefined;
					markList(node as Element);
				} else {
					if (!wrapper) {
						wrapper = document.createElement('div');
						node.before(wrapper);
					}
					wrapper.append(node);
				}
			}
			if (wrapper) mark(wrapper);
		}
	};
	for (const element of [...root.children]) {
		if (isList(element)) markList(element);
		else mark(element);
	}
}

/** Orders unit keys as the units appear in the turn. */
export function compareUnits(a: string, b: string): number {
	const [blockA, unitA] = a.split('-').map(Number);
	const [blockB, unitB] = b.split('-').map(Number);
	return blockA - blockB || unitA - unitB;
}

/** The code names in an element, which the transcription should spell right. */
export function keytermsIn(element: Element): string[] {
	const terms = [...element.querySelectorAll('code')].map((code) => code.textContent.trim());
	return [...new Set(terms)].filter((term) => term && term.length <= 60).slice(0, 50);
}

/**
 * Calls `onComment` when a unit is swiped left, or clicked with a mouse. `dictate` is
 * true for a long swipe. Returns a function that stops listening.
 *
 * The units need `touch-action: pan-y`, so that the browser scrolls up and down and
 * leaves sideways movement to this. `data-swipe` on the unit tells the styles what
 * letting go would do.
 */
export function swipeUnits(
	root: HTMLElement,
	onComment: (unit: HTMLElement, dictate: boolean) => void
): () => void {
	let swipe: { unit: HTMLElement; id: number; x: number; y: number; locked: boolean } | undefined;

	const unitOf = (event: Event) =>
		event.target instanceof Element ? event.target.closest<HTMLElement>('[data-unit]') : null;

	function reset() {
		if (swipe) {
			swipe.unit.style.translate = '';
			delete swipe.unit.dataset.swipe;
		}
		swipe = undefined;
	}

	const stage = (distance: number) =>
		distance >= DICTATE_PX ? 'dictate' : distance >= COMMENT_PX ? 'comment' : 'none';

	const listeners = {
		pointerdown(event: PointerEvent) {
			reset();
			const unit = unitOf(event);
			if (!unit || !event.isPrimary || event.pointerType === 'mouse') return;
			swipe = { unit, id: event.pointerId, x: event.clientX, y: event.clientY, locked: false };
		},
		pointermove(event: PointerEvent) {
			if (swipe?.id !== event.pointerId) return;
			const left = swipe.x - event.clientX;
			const down = Math.abs(event.clientY - swipe.y);
			if (!swipe.locked) {
				if (Math.max(Math.abs(left), down) < SLOP_PX) return;
				if (left < down) return reset();
				swipe.locked = true;
				swipe.unit.setPointerCapture(event.pointerId);
			}
			swipe.unit.style.translate = `${-Math.max(0, Math.min(left, DICTATE_PX + 30))}px`;
			swipe.unit.dataset.swipe = stage(left);
		},
		pointerup(event: PointerEvent) {
			if (swipe?.id !== event.pointerId) return;
			const { unit, locked, x } = swipe;
			reset();
			const result = stage(x - event.clientX);
			if (locked && result !== 'none') onComment(unit, result === 'dictate');
		},
		pointercancel: reset,
		click(event: PointerEvent) {
			const unit = unitOf(event);
			if (!unit || event.pointerType !== 'mouse') return;
			if ((event.target as Element).closest('a') || !getSelection()?.isCollapsed) return;
			onComment(unit, false);
		}
	};
	for (const [type, listener] of Object.entries(listeners)) {
		root.addEventListener(type, listener as EventListener);
	}
	return () => {
		for (const [type, listener] of Object.entries(listeners)) {
			root.removeEventListener(type, listener as EventListener);
		}
	};
}
