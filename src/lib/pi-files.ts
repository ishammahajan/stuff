// Makes the laptop files that a Pi turn names tappable. The hub decides which names are
// files that this phone may open.

export interface PiFile {
	/** Absolute path on the laptop. */
	path: string;
	/** The line to show, from 1. */
	line?: number;
}

const LINE = String.raw`(?::(\d+)|#L(\d+))?`;

/**
 * Links every name in `files` inside `root`, with the line number after it. Running it
 * again only adds links.
 */
export function linkFiles(
	root: HTMLElement,
	files: Record<string, string> | undefined,
	onopen: (file: PiFile) => void
): void {
	if (!files) return;

	function link(name: string, line: string | undefined): HTMLAnchorElement {
		const anchor = document.createElement('a');
		// An address makes it focusable. The click never follows it.
		anchor.href = '/pi';
		anchor.className = 'file';
		anchor.draggable = false;
		anchor.addEventListener('click', (event) => {
			event.preventDefault();
			onopen({ path: files![name], line: line ? Number(line) : undefined });
		});
		return anchor;
	}

	// Markdown links to a path, which `markdown.ts` leaves for this.
	for (const element of root.querySelectorAll<HTMLElement>('[data-path]')) {
		const [, name, a, b] = new RegExp(`^(.*?)${LINE}$`).exec(element.dataset.path!) ?? [];
		if (!name || !Object.hasOwn(files, name)) continue;
		const anchor = link(name, a ?? b);
		anchor.append(...element.childNodes);
		element.replaceWith(anchor);
	}

	const names = Object.keys(files)
		.sort((a, b) => b.length - a.length)
		.map((name) => name.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'));
	// A whole name only, not the end or the start of a longer path.
	const pattern = new RegExp(String.raw`(?<![\w/.~@+-])(${names.join('|')})(?![\w/-]|\.\w)${LINE}`, 'g');
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	for (const node of nodes) {
		if (node.parentElement?.closest('a, .comment')) continue;
		const parts: (string | Node)[] = [];
		let end = 0;
		for (const match of node.data.matchAll(pattern)) {
			const anchor = link(match[1], match[2] ?? match[3]);
			anchor.textContent = match[0];
			parts.push(node.data.slice(end, match.index), anchor);
			end = match.index + match[0].length;
		}
		if (parts.length) node.replaceWith(...parts, node.data.slice(end));
	}
}
