<!--
	Shows the project folder of a session over the Pi screen: its folders, a search by name,
	and the files Git shows as changed. Files open in `PiFileViewer`, on top of this.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { PiChangedFile, PiEntry, PiLink } from '#lib/pi-link.ts';

	interface Props {
		link: PiLink;
		/** The session's folder, where the search and the changes start. */
		root: string;
		/** The folder that is open: `root`, or one below it. */
		path: string;
		onfolder: (path: string) => void;
		onfile: (path: string) => void;
		/** Goes back one folder, or closes the browser. */
		onback: () => void;
		onclose: () => void;
	}
	let { link, root, path, onfolder, onfile, onback, onclose }: Props = $props();

	const SEARCH_DELAY_MS = 300;
	const CHANGES = { new: 'New', changed: 'Changed', deleted: 'Deleted' };

	let dialog: HTMLDialogElement;
	let content: HTMLElement;
	let tab = $state<'files' | 'changed'>('files');
	let query = $state('');
	/** Folders seen so far, so going back shows them at once. */
	let folders = $state.raw<Record<string, { entries: PiEntry[]; more: boolean }>>({});
	let found = $state.raw<{ files: string[]; more: boolean }>();
	/** `files` is absent when the folder is not in a Git repository. */
	let changes = $state.raw<{ files?: PiChangedFile[]; more?: boolean }>();
	let loading = $state(false);
	let error = $state('');
	let attempt = $state(0);
	const scrolls = new Map<string, number>();

	let words = $derived(query.trim());
	let mode = $derived<'search' | 'files' | 'changed'>(words ? 'search' : tab);
	let listing = $derived(folders[path]);
	/** The folder that the list covers. The search and the changes cover the whole project. */
	let covered = $derived(mode === 'files' ? path : root);
	let name = $derived(covered.slice(covered.lastIndexOf('/') + 1));

	onMount(() => dialog.showModal());

	/** Loads what is shown. A newer request replaces one that is still on its way. */
	$effect(() => {
		void attempt;
		const [shown, folder, text] = [mode, path, words];
		let stale = false;
		async function load() {
			try {
				if (shown === 'search') {
					const result = await link.searchFiles(root, text);
					if (!stale) found = result;
				} else if (shown === 'changed') {
					const result = await link.changedFiles(root);
					if (!stale) changes = result;
				} else {
					const result = await link.listFolder(folder);
					if (!stale) folders = { ...folders, [folder]: result };
				}
			} catch (cause) {
				if (!stale) error = cause instanceof Error ? cause.message : 'The laptop did not answer.';
			} finally {
				if (!stale) loading = false;
			}
		}
		loading = true;
		error = '';
		const timer = setTimeout(load, shown === 'search' ? SEARCH_DELAY_MS : 0);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	// Each view starts at its top, and a folder where it was left.
	$effect(() => {
		const top = mode === 'files' ? (scrolls.get(path) ?? 0) : 0;
		void tick().then(() => (content.scrollTop = top));
	});

	function onscroll() {
		if (mode === 'files' && listing) scrolls.set(path, content.scrollTop);
	}
</script>

{#snippet file(relative: string, change?: PiChangedFile['change'])}
	{@const cut = relative.lastIndexOf('/') + 1}
	<li>
		<button
			class="entry"
			disabled={change === 'deleted'}
			onclick={() => onfile(`${root}/${relative}`)}
		>
			<span class="label">
				<span class="name">{relative.slice(cut)}</span>
				{#if cut}<span class="muted">{relative.slice(0, cut - 1)}</span>{/if}
			</span>
			{#if change}<span class="change {change}">{CHANGES[change]}</span>{/if}
		</button>
	</li>
{/snippet}

<dialog
	bind:this={dialog}
	aria-label="Files"
	oncancel={(event) => {
		event.preventDefault();
		onback();
	}}
>
	<header>
		<div class="line">
			<button class="back" onclick={onback}>‹ Back</button>
			{#if path !== root}<button class="back" onclick={onclose}>Close</button>{/if}
		</div>
		<h1>{name}</h1>
		<p class="muted path">{covered}</p>
		<input
			type="search"
			aria-label="Search files by name"
			placeholder="Search files by name"
			autocapitalize="off"
			autocomplete="off"
			autocorrect="off"
			spellcheck="false"
			bind:value={query}
		/>
		{#if !words}
			<div class="tabs">
				<button aria-pressed={tab === 'files'} onclick={() => (tab = 'files')}>Files</button>
				<button aria-pressed={tab === 'changed'} onclick={() => (tab = 'changed')}>Changed</button>
			</div>
		{/if}
	</header>

	<div class="content" bind:this={content} {onscroll}>
		{#if error}
			<p class="note error" role="alert">{error}</p>
			<button class="retry" onclick={() => attempt++}>Try again</button>
		{:else if mode === 'search'}
			{#if found}
				<ul>
					{#each found.files as item (item)}{@render file(item)}{/each}
				</ul>
				{#if found.more}
					<p class="note">Only the first {found.files.length} are shown. Type more to narrow it down.</p>
				{:else if !found.files.length && !loading}
					<p class="note">No file matches. Files that Git ignores are not searched.</p>
				{/if}
			{/if}
		{:else if mode === 'changed'}
			{#if changes}
				<ul>
					{#each changes.files ?? [] as item (item.path)}{@render file(item.path, item.change)}{/each}
				</ul>
				{#if !changes.files}
					<p class="note">This folder is not in a Git repository.</p>
				{:else if changes.more}
					<p class="note">Only the first {changes.files.length} are shown.</p>
				{:else if !changes.files.length}
					<p class="note">Nothing changed since the last commit.</p>
				{/if}
			{/if}
		{:else if listing}
			<ul>
				{#each listing.entries as entry (entry.name)}
					<li>
						<button
							class="entry"
							onclick={() => (entry.folder ? onfolder : onfile)(`${path}/${entry.name}`)}
						>
							<span class="name">{entry.name}</span>
							{#if entry.folder}<span class="muted" aria-label="Folder">›</span>{/if}
						</button>
					</li>
				{/each}
			</ul>
			{#if listing.more}
				<p class="note">Only the first {listing.entries.length} are shown. Search finds the others.</p>
			{:else if !listing.entries.length}
				<p class="note">Nothing here can be shown.</p>
			{/if}
		{/if}
		{#if loading && !(mode === 'search' ? found : mode === 'changed' ? changes : listing)}
			<p class="note" role="status">Loading…</p>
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

	.line {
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

	h1 {
		margin: 0.4rem 0 0;
		font-size: 1.0625rem;
		overflow-wrap: anywhere;
	}

	.muted,
	.note {
		color: var(--muted);
	}

	.path {
		margin: 0.1rem 0 0.6rem;
		font-size: 0.75rem;
		overflow-wrap: anywhere;
	}

	input {
		box-sizing: border-box;
		width: 100%;
		padding: 0.55rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		background: var(--surface);
		color: inherit;
		font: inherit;
		/* Safari zooms into a field with smaller text. */
		font-size: 1rem;
	}

	.tabs {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.6rem;
	}

	.tabs button,
	.retry {
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 0.8125rem;
	}

	.tabs [aria-pressed='true'] {
		border-color: var(--accent);
		color: var(--accent);
	}

	.retry {
		margin: 0 1rem;
	}

	.content {
		flex: 1;
		min-height: 0;
		overflow: auto;
		overscroll-behavior: contain;
		padding-bottom: env(safe-area-inset-bottom);
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.entry {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		width: 100%;
		min-height: 2.9rem;
		padding: 0.5rem 1rem;
		border: 0;
		border-bottom: 1px solid var(--border);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
	}

	.entry:disabled {
		opacity: 0.6;
	}

	.label {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.label .muted {
		font-size: 0.75rem;
	}

	.name,
	.label .muted {
		overflow-wrap: anywhere;
	}

	.change {
		flex-shrink: 0;
		color: var(--muted);
		font-size: 0.75rem;
	}

	.change.new {
		color: var(--accent);
	}

	.error,
	.change.deleted {
		color: var(--danger);
	}

	.note {
		margin: 1rem;
		font-size: 0.875rem;
	}

	.note.error {
		color: var(--danger);
	}
</style>
