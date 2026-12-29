// Highlights code away from the page, so a long file never blocks scrolling. Each language
// is a separate file, loaded the first time it is needed.
import { createHighlighterCore, type LanguageRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { HighlightAnswer, HighlightRequest } from './highlight.ts';

const LANGUAGES: Record<string, () => Promise<{ default: LanguageRegistration[] }>> = {
	bash: () => import('shiki/langs/bash.mjs'),
	c: () => import('shiki/langs/c.mjs'),
	cpp: () => import('shiki/langs/cpp.mjs'),
	css: () => import('shiki/langs/css.mjs'),
	diff: () => import('shiki/langs/diff.mjs'),
	dockerfile: () => import('shiki/langs/dockerfile.mjs'),
	fish: () => import('shiki/langs/fish.mjs'),
	go: () => import('shiki/langs/go.mjs'),
	html: () => import('shiki/langs/html.mjs'),
	ini: () => import('shiki/langs/ini.mjs'),
	java: () => import('shiki/langs/java.mjs'),
	javascript: () => import('shiki/langs/javascript.mjs'),
	json: () => import('shiki/langs/json.mjs'),
	jsonc: () => import('shiki/langs/jsonc.mjs'),
	jsx: () => import('shiki/langs/jsx.mjs'),
	kdl: () => import('shiki/langs/kdl.mjs'),
	lua: () => import('shiki/langs/lua.mjs'),
	make: () => import('shiki/langs/make.mjs'),
	markdown: () => import('shiki/langs/markdown.mjs'),
	python: () => import('shiki/langs/python.mjs'),
	rust: () => import('shiki/langs/rust.mjs'),
	scss: () => import('shiki/langs/scss.mjs'),
	sql: () => import('shiki/langs/sql.mjs'),
	svelte: () => import('shiki/langs/svelte.mjs'),
	swift: () => import('shiki/langs/swift.mjs'),
	toml: () => import('shiki/langs/toml.mjs'),
	tsx: () => import('shiki/langs/tsx.mjs'),
	typescript: () => import('shiki/langs/typescript.mjs'),
	xml: () => import('shiki/langs/xml.mjs'),
	yaml: () => import('shiki/langs/yaml.mjs')
};

const highlighter = createHighlighterCore({
	themes: [
		import('shiki/themes/github-light-default.mjs'),
		import('shiki/themes/github-dark-default.mjs')
	],
	// Smaller than the default WebAssembly engine. `forgiving` skips a rule it can't run.
	engine: createJavaScriptRegexEngine({ forgiving: true })
});

async function highlight({ code, language }: HighlightRequest): Promise<string | null> {
	const load = Object.hasOwn(LANGUAGES, language) ? LANGUAGES[language] : undefined;
	if (!load) return null;
	const shiki = await highlighter;
	await shiki.loadLanguage(load());
	const html = shiki.codeToHtml(code, {
		lang: language,
		themes: { light: 'github-light-default', dark: 'github-dark-default' },
		defaultColor: 'light-dark()',
		// Such lines are minified code, and slow.
		tokenizeMaxLineLength: 2000
	});
	const lines = html.slice(html.indexOf('<code>') + '<code>'.length, html.lastIndexOf('</code>'));
	// Each line is a block of its own.
	return lines.replaceAll('</span>\n<span class="line">', '</span><span class="line">');
}

self.onmessage = async ({ data }: MessageEvent<HighlightRequest>) => {
	const html = await highlight(data).catch(() => null);
	self.postMessage({ id: data.id, html } satisfies HighlightAnswer);
};
