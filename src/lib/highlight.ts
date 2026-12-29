// Turns code into HTML with one `<span class="line">` per line, highlighted by a worker.
import { escape } from './markdown.ts';

export interface HighlightRequest {
	id: number;
	code: string;
	/** A key of `LANGUAGES` in `highlight.worker.ts`. */
	language: string;
}

export interface HighlightAnswer {
	id: number;
	html: string | null;
}

/** File extensions and Markdown code labels that differ from the language's name. */
const ALIASES: Record<string, string> = {
	cc: 'cpp',
	cjs: 'javascript',
	conf: 'ini',
	cts: 'typescript',
	h: 'c',
	hpp: 'cpp',
	htm: 'html',
	js: 'javascript',
	jsonl: 'json',
	makefile: 'make',
	md: 'markdown',
	mjs: 'javascript',
	mk: 'make',
	mts: 'typescript',
	patch: 'diff',
	plist: 'xml',
	py: 'python',
	rs: 'rust',
	service: 'ini',
	sh: 'bash',
	shell: 'bash',
	svg: 'xml',
	ts: 'typescript',
	webmanifest: 'json',
	yml: 'yaml',
	zsh: 'bash'
};

/** The language of a file, by its extension, or by its name when it has none. */
export function languageOf(path: string): string {
	const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
	// These allow comments, although they are named as plain JSON.
	if (/^[tj]sconfig.*\.json$/.test(name)) return 'jsonc';
	const extension = name.slice(name.lastIndexOf('.') + 1);
	return Object.hasOwn(ALIASES, extension) ? ALIASES[extension] : extension;
}

export const plainLines = (code: string): string =>
	code
		.split('\n')
		.map((line) => `<span class="line">${escape(line)}</span>`)
		.join('');

let worker: Worker | undefined;
let lastId = 0;
const pending = new Map<number, (html: string | null) => void>();

/** Highlighted lines, or null when the language is unknown or highlighting fails. */
export function highlight(code: string, language: string): Promise<string | null> {
	if (!worker) {
		worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<HighlightAnswer>) => {
			pending.get(data.id)?.(data.html);
			pending.delete(data.id);
		};
		// It could not load, for example after a new version was deployed.
		worker.onerror = () => {
			worker?.terminate();
			worker = undefined;
			for (const resolve of pending.values()) resolve(null);
			pending.clear();
		};
	}
	const id = ++lastId;
	return new Promise((resolve) => {
		pending.set(id, resolve);
		worker!.postMessage({ id, code, language } satisfies HighlightRequest);
	});
}
