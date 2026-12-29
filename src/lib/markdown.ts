// Turns Pi's Markdown into HTML that is safe to insert. Pi quotes files and web pages,
// so raw HTML is shown as text, only web and mail links work, and images become links
// (loading one would tell its host that the turn was read). Any other address is kept in
// `data-path`, because it may name a file on the laptop (see `pi-files.ts`).
import { Marked } from 'marked';

export const escape = (text: string) =>
	text.replace(
		/[&<>"']/g,
		(char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!
	);

/** A link when the address is safe to open, or else its text. `label` is HTML. */
function link(href: string, label: string): string {
	if (!/^(https?:|mailto:)/i.test(href)) return `<span data-path="${escape(href)}">${label}</span>`;
	return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

const marked = new Marked({
	renderer: {
		html: ({ text }) => escape(text),
		link({ href, tokens }) {
			return link(href, this.parser.parseInline(tokens));
		},
		image: ({ href, text }) => link(href, escape(text || href))
	}
});

export const renderMarkdown = (text: string): string => marked.parse(text, { async: false });
