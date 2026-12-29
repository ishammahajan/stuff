<script lang="ts" module>
	export interface PiComment {
		/** The key of the unit it is about; see `markUnits`. */
		unit: string;
		quote: string;
		keyterms: string[];
		text: string;
	}

	/** What the user has written in a session and not sent. */
	export interface PiDraft {
		reply: string;
		/** The turn that the comments are about. */
		open?: string;
		comments: PiComment[];
	}
</script>

<script lang="ts">
	import { flushSync, onDestroy, tick } from 'svelte';
	import { renderMarkdown } from '#lib/markdown.ts';
	import { Dictation } from '#lib/pi-dictation.svelte.ts';
	import { linkFiles, type PiFile } from '#lib/pi-files.ts';
	import type { PiBlock, PiLink, PiView } from '#lib/pi-link.ts';
	import { keytermsIn, markUnits, swipeUnits } from '#lib/pi-units.ts';

	interface Props {
		view: PiView;
		draft: PiDraft;
		link: PiLink;
		busy: boolean;
		onsend: () => void;
		onfile: (file: PiFile) => void;
	}
	let { view, draft = $bindable(), link, busy, onsend, onfile }: Props = $props();

	const dictation = new Dictation();
	let article: HTMLElement;
	let replyField: HTMLTextAreaElement;
	let seconds = $state(0);

	let listening = $derived(dictation.phase === 'starting' || dictation.phase === 'listening');
	/** The comments on the turn that is waiting; none once it is answered. */
	let comments = $derived(view.open && draft.open === view.open ? draft.comments : []);
	let empty = $derived(!draft.reply.trim() && !comments.some(({ text }) => text.trim()));
	let commentable = $derived(view.state === 'turn' && view.open !== undefined);
	let hint = $derived.by(() => {
		if (view.state === 'gone') return '';
		if (view.state === 'working') return 'Pi is working. You can write now, and send when it is done.';
		if (view.state === 'compose') return 'Write the first message of this session.';
		if (commentable) return 'Swipe a paragraph left to comment on it, or further to dictate the comment.';
		return view.open ? '' : 'This session is not waiting for a reply.';
	});
	/** Skills and prompts that match, while the reply is only a slash and part of a name. */
	let matches = $derived.by(() => {
		const typed = /^\/(\S*)$/.exec(draft.reply)?.[1].toLowerCase();
		// Quotes would come before the command, and then Pi doesn't run it.
		if (typed === undefined || comments.length) return [];
		const starts = (name: string) =>
			[name, name.replace(/^skill:/, '')].some((text) => text.toLowerCase().startsWith(typed));
		return view.commands
			.filter(({ name }) => name.toLowerCase().includes(typed))
			.sort((a, b) => Number(starts(b.name)) - Number(starts(a.name)));
	});
	let fieldError = $state('');

	// Follows a live turn while its end is in view.
	$effect.pre(() => {
		if (!view.blocks.length || view.state !== 'working') return;
		const root = document.documentElement;
		if (root.scrollHeight - innerHeight - scrollY > 80) return;
		void tick().then(() => scrollTo(0, root.scrollHeight));
	});

	// Leaving the turn keeps what was dictated.
	onDestroy(() => void dictation.stop());

	$effect(() => {
		if (!listening) return;
		seconds = 0;
		const timer = setInterval(() => (seconds += 1), 1000);
		return () => clearInterval(timer);
	});

	const fieldOf = (key: string) =>
		article.querySelector<HTMLTextAreaElement>(`[data-comment="${key}"] textarea`);

	/** Opens the comment on a unit, and starts typing or dictating it. */
	function comment(unit: HTMLElement, dictate: boolean) {
		if (!commentable || busy) return;
		const key = unit.dataset.unit!;
		if (!draft.comments.some((item) => item.unit === key)) {
			draft.comments.push({
				unit: key,
				quote: unit.textContent.trim(),
				keyterms: keytermsIn(unit),
				text: ''
			});
			// Safari opens the keyboard only while it handles the touch.
			flushSync();
		}
		if (dictate) dictateComment(draft.comments.find((item) => item.unit === key)!);
		else fieldOf(key)?.focus();
		fieldOf(key)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}

	function dictateComment(item: PiComment) {
		void dictation.start(link, {
			key: item.unit,
			keyterms: $state.snapshot(item.keyterms),
			before: item.text,
			write: (text) => (item.text = text)
		});
	}

	function dictateReply() {
		// Read now, because the text goes here even after the turn is closed.
		const target = draft;
		void dictation.start(link, {
			key: 'reply',
			keyterms: keytermsIn(article),
			before: target.reply,
			write: (text) => (target.reply = text)
		});
	}

	function choose(name: string) {
		draft.reply = `/${name} `;
		replyField.focus();
	}

	/** Shows or hides a field in every call of the tool, here and on the laptop. */
	async function toggleField(tool: string, side: 'input' | 'output', field: string, shown: boolean) {
		fieldError = '';
		try {
			const result = await link.request({ type: 'field', tool, side, field, shown });
			if (result.status !== 200) throw new Error(result.message ?? 'The choice was not saved.');
		} catch (error) {
			fieldError = error instanceof Error ? error.message : 'The choice was not saved.';
		}
	}

	const chosen = (block: Extract<PiBlock, { kind: 'tool' }>) =>
		[...Object.values(block.input), ...Object.values(block.output)].some((value) => value !== null);

	function remove(item: PiComment) {
		if (dictation.target === item.unit) dictation.cancel();
		draft.comments = draft.comments.filter(({ unit }) => unit !== item.unit);
	}

	/** Moves a comment to below its unit, inside the rendered Markdown. */
	const place = (key: string) => (node: HTMLElement) => {
		// `article` is not set yet when a saved draft opens with comments.
		const unit = node.closest('article')?.querySelector(`[data-unit="${key}"]`);
		unit?.after(node);
		unit?.classList.add('commented');
		return () => {
			unit?.classList.remove('commented');
			node.remove();
		};
	};
</script>

{#snippet fields(
	tool: string,
	side: 'input' | 'output',
	values: Record<string, string | null>,
	files: PiBlock['files']
)}
	{@const names = Object.keys(values)}
	{#if names.length}
		<div class="names">
			<span>{side === 'input' ? 'Input' : 'Output'}</span>
			{#each names as name (name)}
				{@const shown = values[name] !== null}
				<button
					type="button"
					aria-pressed={shown}
					onclick={() => toggleField(tool, side, name, !shown)}>{name}</button
				>
			{/each}
		</div>
		{#each names.filter((name) => values[name] !== null) as name (name)}
			<p class="field">{name}</p>
			<!-- Made again for a new value, because the links replace its text. -->
			{#key values[name]}
				<pre class="value" {@attach (root) => linkFiles(root, files, onfile)}>{values[name]}</pre>
			{/key}
		{/each}
	{/if}
{/snippet}

{#if hint}<p class="muted">{hint}</p>{/if}

<article bind:this={article} {@attach (root) => swipeUnits(root, comment)}>
	{#each view.blocks as block, index (index)}
		{#if block.kind === 'tool'}
			<details class="tool" open={chosen(block)}>
				<summary>
					{block.name}{block.running ? ' (running…)' : block.isError ? ' (failed)' : ''}
				</summary>
				{@render fields(block.name, 'input', block.input, block.files)}
				{@render fields(block.name, 'output', block.output, block.files)}
			</details>
		{:else if block.kind === 'text'}
			<!-- New text is marked again, because the marks are set on the rendered elements. -->
			{#key block.text}
				<div
					class="text"
					{@attach (root) => markUnits(root, index)}
					{@attach (root) => linkFiles(root, block.files, onfile)}
				>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown escapes HTML -->
					{@html renderMarkdown(block.text)}
				</div>
			{/key}
		{:else}
			<details>
				<summary>Thinking</summary>
				<p class="thinking">{block.text}</p>
			</details>
		{/if}
	{/each}
	{#each comments as item (item.unit)}
		{@const dictating = dictation.target === item.unit}
		<!-- Stays here for Svelte, while `place` moves what is inside. -->
		<div hidden>
			<div class="comment" data-comment={item.unit} {@attach place(item.unit)}>
				<textarea
					rows="2"
					aria-label="Comment on: {item.quote.slice(0, 80)}"
					placeholder={dictating ? 'Listening…' : 'Comment'}
					readonly={dictating}
					bind:value={item.text}
				></textarea>
				<div class="actions">
					{#if dictating}
						<button type="button" class="live" disabled={!listening} onclick={() => dictation.stop()}>
							{listening ? 'Stop' : 'Finishing…'}
						</button>
					{:else}
						<button
							type="button"
							disabled={dictation.phase !== 'idle'}
							onclick={() => dictateComment(item)}>Dictate</button
						>
					{/if}
					<button type="button" onclick={() => remove(item)}>Remove</button>
				</div>
			</div>
		</div>
	{/each}
</article>
{#if fieldError}<p class="error" role="alert">{fieldError}</p>{/if}

<form
	onsubmit={(event) => {
		event.preventDefault();
		onsend();
	}}
>
	<textarea
		bind:this={replyField}
		rows="4"
		aria-label="Reply"
		placeholder={dictation.target === 'reply'
			? 'Listening…'
			: view.state === 'compose'
				? 'Message to Pi'
				: 'Reply to Pi'}
		readonly={dictation.target === 'reply'}
		bind:value={draft.reply}
	></textarea>
	{#if matches.length}
		<ul class="commands" aria-label="Skills and prompts">
			{#each matches as { name, description } (name)}
				<li>
					<button type="button" onclick={() => choose(name)}>
						/{name}
						{#if description}<span>{description}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	<button class="primary" disabled={busy || !view.open || empty || dictation.phase !== 'idle'}>
		{busy ? 'Sending…' : 'Send'}
	</button>
</form>

<div class="dock">
	{#if dictation.notice}<p class="message" role="alert">{dictation.notice}</p>{/if}
	{#if view.state !== 'gone' || dictation.phase !== 'idle'}
		<div class="row">
			<button
				class="pill"
				class:live={listening}
				disabled={busy || dictation.phase === 'finishing'}
				onclick={() => (listening ? dictation.stop() : dictateReply())}
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
				</svg>
				{#if listening}
					Stop {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
				{:else}
					{dictation.phase === 'finishing' ? 'Finishing…' : 'Dictate reply'}
				{/if}
			</button>
			{#if dictation.phase !== 'idle'}
				<button class="cancel" aria-label="Discard dictation" onclick={() => dictation.cancel()}
					>×</button
				>
			{/if}
		</div>
	{/if}
</div>

<style>
	.muted {
		color: var(--muted);
		font-size: 0.875rem;
	}

	article {
		overflow-wrap: anywhere;
		/* Hides what a swipe moves past the edge, without making the page scroll sideways. */
		overflow-x: clip;
	}

	.thinking {
		color: var(--muted);
		font-size: 0.875rem;
		white-space: pre-wrap;
	}

	summary {
		margin: 0.5rem 0;
		color: var(--muted);
		font-size: 0.8125rem;
	}

	.tool summary,
	.value {
		font-family: ui-monospace, monospace;
	}

	.names {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		margin: 0.35rem 0;
		color: var(--muted);
		font-size: 0.8125rem;
	}

	.names button {
		padding: 0.3rem 0.7rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
	}

	.names [aria-pressed='true'] {
		border-color: var(--accent);
		color: var(--accent);
	}

	.field {
		margin: 0.5rem 0 0.2rem;
		color: var(--muted);
		font-size: 0.75rem;
	}

	.value {
		max-height: 16rem;
		margin: 0;
		padding: 0.6rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
		background: var(--surface);
		font-size: 0.75rem;
		white-space: pre-wrap;
		overflow-y: auto;
	}

	.error {
		color: var(--danger);
	}

	.commands {
		width: 100%;
		max-height: 14rem;
		margin: 0;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		background: var(--surface);
		list-style: none;
		overflow-y: auto;
	}

	.commands button {
		width: 100%;
		padding: 0.6rem 0.75rem;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
	}

	.commands span {
		display: block;
		overflow: hidden;
		color: var(--muted);
		font-size: 0.8125rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	form {
		display: grid;
		justify-items: end;
		gap: 0.5rem;
		margin-top: 1.25rem;
	}

	textarea {
		width: 100%;
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		background: var(--surface);
		color: inherit;
		font: inherit;
		/* Safari zooms in on fields with smaller text. */
		font-size: 1rem;
		resize: vertical;
	}

	.primary,
	.actions button {
		padding: 0.6rem 1.1rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
	}

	.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--on-accent);
	}

	button:disabled {
		opacity: 0.5;
	}

	.comment textarea {
		/* Scrolling to a comment stops below the sticky header. */
		scroll-margin-top: 7rem;
	}

	.comment {
		margin: 0.5rem 0 1rem;
		padding-left: 0.75rem;
		border-left: 3px solid var(--accent);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: 0.25rem;
	}

	.actions button {
		padding: 0.4rem 0.9rem;
		font-size: 0.875rem;
	}

	.actions .live {
		border-color: var(--danger);
		color: var(--danger);
	}

	.dock {
		position: fixed;
		left: 50%;
		bottom: max(1rem, env(safe-area-inset-bottom));
		transform: translateX(-50%);
		display: grid;
		justify-items: center;
		gap: 0.5rem;
		width: max-content;
		max-width: calc(100vw - 2rem);
		z-index: 10;
	}

	.row {
		position: relative;
	}

	.pill {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-width: 10rem;
		height: 3.25rem;
		padding: 0 1.1rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		color: var(--muted);
		font: inherit;
		font-variant-numeric: tabular-nums;
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.15);
	}

	.pill:disabled {
		opacity: 1;
	}

	.pill.live {
		border-color: var(--danger);
		color: var(--danger);
	}

	.pill svg {
		width: 1.25rem;
		height: 1.25rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.cancel {
		position: absolute;
		top: 50%;
		left: 100%;
		width: 2.25rem;
		height: 2.25rem;
		transform: translate(0.5rem, -50%);
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface);
		color: var(--muted);
		font: inherit;
		font-size: 1.25rem;
		line-height: 1;
	}

	.message {
		margin: 0;
		padding: 0.35rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		background: var(--surface);
		color: var(--danger);
		font-size: 0.8125rem;
		text-align: center;
	}

	.text :global([data-unit]) {
		position: relative;
		/* Leaves sideways movement to `swipeUnits`. */
		touch-action: pan-y;
	}

	.text :global([data-unit]:not([data-swipe])) {
		transition: translate 150ms;
	}

	.text :global(.commented) {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}

	/* What letting go would do, shown in the space the unit leaves. */
	.text :global([data-swipe]::after) {
		content: 'Comment';
		position: absolute;
		top: 50%;
		left: calc(100% + 0.75rem);
		transform: translateY(-50%);
		color: var(--muted);
		font: 600 0.8125rem system-ui;
		white-space: nowrap;
	}

	.text :global([data-swipe='comment']::after) {
		color: var(--accent);
	}

	.text :global([data-swipe='dictate']::after) {
		content: 'Dictate';
		color: var(--danger);
	}

	.text :global(li) {
		margin-bottom: 0.5rem;
	}

	.text :global(code) {
		padding: 0.1em 0.3em;
		border-radius: 0.3rem;
		background: color-mix(in srgb, var(--muted) 18%, transparent);
		font-family: ui-monospace, monospace;
		font-size: 0.875em;
	}

	.text :global(pre) {
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
		background: var(--surface);
		/* Wrapped, so a sideways swipe on a block stays free for comments. */
		white-space: pre-wrap;
	}

	.text :global(pre code) {
		padding: 0;
		background: none;
	}

	.text :global(table) {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;
	}

	.text :global(:is(th, td)) {
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--border);
		text-align: left;
		vertical-align: top;
	}

	:is(.text, .value) :global(a) {
		color: var(--accent);
	}

	article :global(.file) {
		-webkit-touch-callout: none;
	}

	.text :global(:is(h1, h2, h3)) {
		margin: 1.25rem 0 0.5rem;
		font-size: 1.125rem;
	}
</style>
