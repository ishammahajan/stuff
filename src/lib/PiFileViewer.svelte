<!--
	Shows one file from the laptop over the Pi screen, which stays as it was underneath.
	The file is held in memory only, and is gone once the viewer closes.
-->
<script lang="ts">
	import Panzoom from '@panzoom/panzoom';
	import { onMount, tick } from 'svelte';
	import { highlight, languageOf, plainLines } from '#lib/highlight.ts';
	import { renderMarkdown } from '#lib/markdown.ts';
	import type { PiFilePart, PiLink } from '#lib/pi-link.ts';

	interface Props {
		link: PiLink;
		path: string;
		/** The line to scroll to and mark, from 1. */
		line?: number;
		onclose: () => void;
	}
	let { link, path, line, onclose }: Props = $props();

	/** Longer text is shown without colours, and as source. */
	const MAX_STYLED = 200_000;

	let dialog: HTMLDialogElement;
	let content = $state<HTMLElement>();
	let info = $state.raw<PiFilePart>();
	/** Bytes received so far. */
	let loaded = $state(0);
	let text = $state('');
	let image = $state('');
	/** Lines of `text` with colours, once they are made. */
	let coloured = $state('');
	let loading = $state(false);
	let error = $state('');
	let wrap = $state(false);
	let source = $state(false);

	let decoder = new TextDecoder();
	let closed = false;

	let name = $derived(path.slice(path.lastIndexOf('/') + 1));
	let language = $derived(languageOf(path));
	let complete = $derived(info !== undefined && loaded >= info.size);
	let styled = $derived(complete && text.length <= MAX_STYLED);
	let canRender = $derived(language === 'markdown' && info?.kind === 'text' && styled);
	let rendered = $derived(canRender && !source);
	let code = $derived(text.replace(/\r\n?/g, '\n').replace(/\n$/, ''));

	/** Reads on until `enough`. A file that changes meanwhile is read again from the start. */
	async function load(enough: () => boolean) {
		if (loading) return;
		loading = true;
		error = '';
		try {
			const images: Uint8Array<ArrayBuffer>[] = [];
			for (;;) {
				const part = await link.readFile(path, loaded);
				if (closed) return;
				if (info && info.modified !== part.modified) {
					info = undefined;
					loaded = 0;
					text = '';
					images.length = 0;
					decoder = new TextDecoder();
					continue;
				}
				info = part;
				loaded = part.bytes.length ? loaded + part.bytes.length : part.size;
				if (part.kind === 'text') text += decoder.decode(part.bytes, { stream: loaded < part.size });
				if (part.kind === 'image') images.push(part.bytes);
				if (loaded >= part.size) {
					if (part.kind === 'image') image = URL.createObjectURL(new Blob(images, { type: part.mime }));
					return;
				}
				if (part.kind === 'text' && enough()) return;
			}
		} catch (cause) {
			if (info?.kind === 'image') {
				info = undefined;
				loaded = 0;
			}
			error = cause instanceof Error ? cause.message : 'The file could not be read.';
		} finally {
			loading = false;
		}
	}

	const start = () => load(() => !line || text.split('\n').length > line);

	onMount(() => {
		source = line !== undefined;
		dialog.showModal();
		void start();
		return () => {
			closed = true;
			if (image) URL.revokeObjectURL(image);
		};
	});

	$effect(() => {
		coloured = '';
		if (!styled || rendered || !code) return;
		let stale = false;
		void highlight(code, language).then((html) => {
			if (!stale && html) coloured = html;
		});
		return () => (stale = true);
	});

	/** Colours the code blocks of rendered Markdown. */
	const colourBlocks = (root: HTMLElement) => {
		for (const block of root.querySelectorAll<HTMLElement>('pre > code[class^="language-"]')) {
			const label = block.className.slice('language-'.length);
			void highlight(block.textContent.replace(/\n$/, ''), languageOf(label)).then((html) => {
				if (html) block.innerHTML = html;
			});
		}
	};

	let scrolled = false;
	/** Marks the requested line. It runs again when colours replace the lines. */
	const markLine = (root: HTMLElement) => {
		const target = line ? root.children[line - 1] : undefined;
		if (!target) return;
		target.classList.add('target');
		if (!scrolled) target.scrollIntoView({ block: 'center' });
		scrolled = true;
	};

	/** Wrapping changes the height of the lines, so the line at the top is kept there. */
	async function toggleWrap() {
		const top = content!.getBoundingClientRect().top;
		const lines = content!.querySelectorAll('pre .line');
		const first = [...lines].find((element) => element.getBoundingClientRect().bottom > top);
		wrap = !wrap;
		await tick();
		first?.scrollIntoView({ block: 'start' });
	}

	/** Pinch, drag, wheel, and double tap. */
	const zoomable = (element: HTMLElement) => {
		const panzoom = Panzoom(element, {
			minScale: 1,
			maxScale: 12,
			contain: 'outside',
			panOnlyWhenZoomed: true
		});
		const area = element.parentElement!;
		const toggle = (event: MouseEvent) => {
			if (panzoom.getScale() > 1) panzoom.reset();
			else panzoom.zoomToPoint(3, event, { animate: true });
		};
		area.addEventListener('wheel', panzoom.zoomWithWheel, { passive: false });
		area.addEventListener('dblclick', toggle);
		return () => {
			area.removeEventListener('wheel', panzoom.zoomWithWheel);
			area.removeEventListener('dblclick', toggle);
			panzoom.destroy();
		};
	};

	function sizeOf(bytes: number): string {
		if (bytes < 1000) return `${bytes} bytes`;
		return bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
	}
</script>

<dialog
	bind:this={dialog}
	aria-label={name}
	oncancel={(event) => {
		event.preventDefault();
		onclose();
	}}
>
	<header>
		<div class="line-1">
			<button class="back" onclick={onclose}>‹ Back</button>
			<div class="options">
				{#if canRender}
					<button aria-pressed={source} onclick={() => (source = !source)}>Source</button>
				{/if}
				{#if info?.kind === 'text' && !rendered}
					<button aria-pressed={wrap} onclick={toggleWrap}>Wrap</button>
				{/if}
			</div>
		</div>
		<h1>{name}</h1>
		<p class="muted path">{path}{info ? ` · ${sizeOf(info.size)}` : ''}</p>
	</header>

	<div class="content" class:still={image} bind:this={content}>
		{#if image}
			<img
				src={image}
				alt={name}
				draggable="false"
				onerror={() => (error = 'This browser can’t show this image.')}
				{@attach zoomable}
			/>
		{:else if info?.kind === 'binary'}
			<p class="note">This file is not text or an image, so it can’t be shown here.</p>
		{:else if info?.kind === 'text' && !info.size}
			<p class="note">This file is empty.</p>
		{:else if rendered}
			{#key text}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown escapes HTML -->
				<div class="markdown" {@attach colourBlocks}>{@html renderMarkdown(text)}</div>
			{/key}
		{:else if info?.kind === 'text'}
			{@const html = coloured || plainLines(code)}
			{#key html}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- both sources escape the code -->
				<pre class:wrap><code {@attach markLine}>{@html html}</code></pre>
			{/key}
		{/if}
		{#if error}
			<p class="note error" role="alert">{error}</p>
			{#if !complete}<button class="more" onclick={start}>Try again</button>{/if}
		{:else if loading}
			<p class="note" role="status">
				Loading…{info?.size ? ` ${Math.round((100 * loaded) / info.size)}%` : ''}
			</p>
		{:else if info && !complete}
			<button class="more" onclick={() => load(() => true)}>
				Show more ({sizeOf(info.size - loaded)} left)
			</button>
		{/if}
	</div>
</dialog>

<style>
	dialog {
		width: 100%;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: var(--bg);
		color: inherit;
	}

	dialog[open] {
		display: flex;
		flex-direction: column;
	}

	header {
		padding: max(1rem, env(safe-area-inset-top)) 1rem 0.6rem;
		border-bottom: 1px solid var(--border);
	}

	.line-1 {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 2rem;
	}

	.back {
		padding: 0.25rem 0;
		border: 0;
		background: none;
		color: var(--muted);
		font: inherit;
	}

	.options {
		display: flex;
		gap: 0.5rem;
	}

	.options button,
	.more {
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 0.8125rem;
	}

	.options [aria-pressed='true'] {
		border-color: var(--accent);
		color: var(--accent);
	}

	h1 {
		margin: 0.4rem 0 0;
		font-size: 1.0625rem;
		overflow-wrap: anywhere;
	}

	.path {
		margin: 0.1rem 0 0;
		font-size: 0.75rem;
		overflow-wrap: anywhere;
	}

	.muted,
	.note {
		color: var(--muted);
	}

	.error {
		color: var(--danger);
	}

	.note {
		margin: 1rem;
		font-size: 0.875rem;
	}

	.more {
		margin: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
	}

	.content {
		flex: 1;
		min-height: 0;
		overflow: auto;
		overscroll-behavior: contain;
	}

	.still {
		overflow: hidden;
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: scale-down;
	}

	pre {
		width: max-content;
		min-width: 100%;
		margin: 0;
		padding: 0.5rem 0 calc(1rem + env(safe-area-inset-bottom));
		font-family: ui-monospace, monospace;
		font-size: 0.75rem;
		line-height: 1.55;
		tab-size: 2;
		/* Safari enlarges long lines otherwise. */
		-webkit-text-size-adjust: 100%;
	}

	code {
		display: block;
		font: inherit;
		counter-reset: line;
	}

	pre :global(.line) {
		display: block;
		/* The number sits in the padding, so tab stops count from the code. */
		padding: 0 1rem 0 4rem;
		counter-increment: line;
	}

	/* The number stays in view while a long line scrolls sideways. */
	pre :global(.line::before) {
		content: counter(line);
		position: sticky;
		left: 0;
		display: inline-block;
		width: 3.25rem;
		margin: 0 0.75rem 0 -4rem;
		padding-right: 0.5rem;
		background: var(--bg);
		color: var(--muted);
		text-align: right;
	}

	pre :global(.target),
	pre :global(.target::before) {
		background: color-mix(in srgb, var(--accent) 18%, var(--bg));
	}

	.wrap {
		width: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.markdown {
		max-width: 40rem;
		margin: 0 auto;
		padding: 0.5rem 1rem calc(2rem + env(safe-area-inset-bottom));
		overflow-wrap: anywhere;
	}

	.markdown :global(code) {
		padding: 0.1em 0.3em;
		border-radius: 0.3rem;
		background: color-mix(in srgb, var(--muted) 18%, transparent);
		font-family: ui-monospace, monospace;
		font-size: 0.875em;
	}

	.markdown :global(pre) {
		width: auto;
		min-width: 0;
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
		background: var(--surface);
		overflow-x: auto;
	}

	.markdown :global(pre code) {
		padding: 0;
		background: none;
	}

	.markdown :global(pre .line) {
		display: block;
		min-height: 1lh;
	}

	.markdown :global(table) {
		display: block;
		border-collapse: collapse;
		font-size: 0.875rem;
		overflow-x: auto;
	}

	.markdown :global(:is(th, td)) {
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--border);
		text-align: left;
		vertical-align: top;
	}

	.markdown :global(a) {
		color: var(--accent);
	}
</style>
