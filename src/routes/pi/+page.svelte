<script lang="ts">
	import { onMount } from 'svelte';
	import { browser } from '$app/env';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { renderMarkdown } from '#lib/markdown.ts';
	import {
		isSecret,
		loadKeys,
		pair,
		PiLink,
		unpair,
		type PiSession,
		type PiTurn
	} from '#lib/pi-link.ts';

	const STATUS = { starting: 'Starting', idle: 'Idle', working: 'Working', waiting: 'Waiting' };

	/** Whether this phone holds keys; null until they are looked up. */
	let paired = $state<boolean | null>(null);
	/** The secret from a pairing link, until the user confirms it. */
	let secret = $state('');
	/** A scanned code opens in Safari, but the iPhone app keeps its own keys. */
	const inSafari = browser && /iPhone/.test(navigator.userAgent) && !('Capacitor' in window);
	/** Whether the laptop is connected; null until the relay says. */
	let online = $state<boolean | null>(null);
	/** Null until the laptop sends the list. */
	let sessions = $state<PiSession[] | null>(null);
	let turn = $state<PiTurn | null>(null);
	/** Unsent replies by turn, kept while the page is open. */
	let drafts = $state<Record<string, string>>({});
	let busy = $state(false);
	let message = $state('');
	let notice = $state('');
	let link: PiLink | undefined;

	let openId = $derived(page.state.piSession);
	let session = $derived(sessions?.find(({ id }) => id === openId));
	let waiting = $derived(sessions?.filter(({ status }) => status === 'waiting') ?? []);
	let others = $derived(sessions?.filter(({ status }) => status !== 'waiting') ?? []);
	/** The open turn was answered on the laptop, or its session ended. */
	let answered = $derived(turn !== null && sessions !== null && session?.turnId !== turn.id);

	function connect(keys: ConstructorParameters<typeof PiLink>[0]) {
		link?.close();
		link = new PiLink(
			keys,
			(value) => (online = value),
			(value) => (sessions = value)
		);
		paired = true;
		online = null;
		sessions = null;
		link.connect();
	}

	onMount(() => {
		let gone = false;
		loadKeys()
			.then((keys) => {
				if (gone) return;
				if (keys) connect(keys);
				else paired = false;
			})
			.catch(() => {
				paired = false;
				message = 'This browser blocks storage, so it can’t be paired. Turn off private browsing.';
			});
		return () => {
			gone = true;
			link?.close();
		};
	});

	// Takes the secret out of the address, so it stays out of the history and screenshots.
	afterNavigate(() => {
		const hash = location.hash.slice(1);
		if (!hash) return;
		if (isSecret(hash)) secret = hash;
		void goto('/pi', { state: {}, shallow: true, replace: true });
	});

	function onvisibilitychange() {
		if (document.visibilityState === 'visible') link?.connect();
	}

	/** Runs one action at a time, and shows why it failed. */
	async function run(action: () => Promise<void>) {
		if (busy) return;
		busy = true;
		message = '';
		notice = '';
		try {
			await action();
		} catch (error) {
			message = error instanceof Error ? error.message : 'Something went wrong.';
		} finally {
			busy = false;
		}
	}

	const confirmPairing = () =>
		run(async () => {
			connect(await pair(secret));
			secret = '';
		});

	const endPairing = () =>
		run(async () => {
			if (!confirm('Unpair? You will need a new scan of the laptop’s code to use Pi here.')) return;
			await unpair();
			link?.close();
			link = undefined;
			paired = false;
			sessions = null;
		});

	function openTurn(id: string) {
		message = '';
		notice = '';
		void goto('/pi', { state: { piSession: id }, shallow: true });
	}

	// Loads the turn of the session that is open. Going back clears it.
	$effect(() => {
		const id = openId;
		turn = null;
		if (!id || !link) return;
		let current = true;
		link
			.request({ type: 'open', session: id })
			.then((result) => {
				if (!current) return;
				if (result.turn) turn = result.turn;
				else message = result.message ?? 'The turn could not be opened.';
			})
			.catch((error: Error) => {
				if (current) message = error.message;
			});
		return () => {
			current = false;
		};
	});

	const send = () =>
		run(async () => {
			const answering = turn;
			const reply = answering && drafts[answering.id]?.trim();
			if (!answering || !reply || !link) return;
			const result = await link.request({ type: 'reply', turnId: answering.id, reply });
			if (result.status >= 300) throw new Error(result.message ?? 'The reply was not delivered.');
			delete drafts[answering.id];
			// 202: Pi was busy, so the reply waits in its editor on the laptop.
			notice = result.status === 200 ? 'Sent.' : (result.message ?? 'Delivered.');
			if (turn === answering) history.back();
		});

	function since(time: number | undefined): string {
		if (!time) return '';
		const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000));
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${minutes} min`;
		return minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`;
	}
</script>

<svelte:head>
	<title>Pi</title>
</svelte:head>

<svelte:document {onvisibilitychange} />

<main>
	<header>
		{#if openId}
			<button class="back" onclick={() => history.back()}>‹ Pi</button>
		{:else}
			<a class="back" href="/">‹ Stuff</a>
		{/if}
		{#if paired}
			<span class="state" class:online>
				{online === null ? 'Connecting…' : online ? 'Laptop connected' : 'Laptop not connected'}
			</span>
		{/if}
	</header>

	{#if message}<p class="error" role="alert">{message}</p>{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}

	{#if secret}
		<h1>Pair this phone?</h1>
		<p>
			This connects Stuff to Pi on the laptop that showed the code. Continue only if you just ran
			<code>hub/pi-hub.ts pair</code> yourself.
		</p>
		<div class="buttons">
			<button class="primary" disabled={busy} onclick={confirmPairing}>Pair</button>
			<button disabled={busy} onclick={() => (secret = '')}>Cancel</button>
		</div>
		{#if inSafari}
			<p>
				To pair the Stuff app instead, sign in there first, then
				<a href={`stuff://pi#${secret}`}>open the code in the app</a>.
			</p>
		{/if}
	{:else if paired === false}
		<h1>Pi</h1>
		<p>Read and answer the Pi sessions on your laptop.</p>
		<ol>
			<li>
				On the laptop, in the Pi Workbench folder, run
				<code>hub/pi-hub.ts pair {page.url.origin}</code>.
			</li>
			<li>
				Scan the code it shows with this phone’s camera. It opens in Safari, which offers to pass it
				to the Stuff app.
			</li>
		</ol>
		<p class="muted">
			Messages are encrypted between the phone and the laptop. Stuff passes them on and can’t read
			them.
		</p>
	{:else if openId}
		<h1>{session?.name ?? 'Pi'}</h1>
		{#if turn}
			<article>
				{#each turn.blocks as block, index (index)}
					{#if block.kind === 'tool'}
						<p class="tool">{block.name}{block.isError ? ' (failed)' : ''}</p>
					{:else if block.kind === 'text'}
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown escapes HTML -->
						<div class="text">{@html renderMarkdown(block.text)}</div>
					{:else}
						<details>
							<summary>Thinking</summary>
							<p class="thinking">{block.text}</p>
						</details>
					{/if}
				{/each}
			</article>
			{#if answered && !busy}
				<p class="notice">This turn is no longer waiting for a reply.</p>
			{/if}
			<form
				onsubmit={(event) => {
					event.preventDefault();
					send();
				}}
			>
				<textarea
					rows="4"
					aria-label="Reply"
					placeholder="Reply to Pi"
					bind:value={drafts[turn.id]}
				></textarea>
				<button class="primary" disabled={busy || answered || !drafts[turn.id]?.trim()}>
					{busy ? 'Sending…' : 'Send'}
				</button>
			</form>
		{:else if !message}
			<p class="muted">Loading…</p>
		{/if}
	{:else if paired}
		<h1>Pi</h1>
		{#if sessions}
			<section>
				<h2>Waiting for you</h2>
				{#each waiting as item (item.id)}
					<button class="session" onclick={() => openTurn(item.id)}>
						<span class="name">{item.name}</span>
						<span class="muted">{item.folder} · {since(item.waitingSince)}</span>
					</button>
				{:else}
					<p class="muted">No turns are waiting.</p>
				{/each}
			</section>
			{#if others.length}
				<section>
					<h2>Other sessions</h2>
					{#each others as item (item.id)}
						<div class="session">
							<span class="name">{item.name}</span>
							<span class="muted">{item.folder} · {STATUS[item.status]}</span>
						</div>
					{/each}
				</section>
			{/if}
		{:else if online === false}
			<p class="muted">
				Your laptop may be asleep, offline, or unpaired. This page connects by itself when it is back.
			</p>
		{:else}
			<p class="muted">Loading…</p>
		{/if}
		<button class="unpair" disabled={busy} onclick={endPairing}>Unpair</button>
	{/if}
</main>

<style>
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1.25rem 1rem 0;
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 1rem;
	}

	.back {
		padding: 0;
		border: 0;
		background: none;
		color: var(--muted);
		font: inherit;
		text-decoration: none;
	}

	h1 {
		overflow-wrap: anywhere;
	}

	h2 {
		margin: 1.5rem 0 0.5rem;
		font-size: 1rem;
	}

	.muted,
	.state {
		color: var(--muted);
		font-size: 0.875rem;
	}

	.state.online {
		color: var(--accent);
	}

	.error {
		color: var(--danger);
	}

	.notice {
		padding: 0.6rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		font-size: 0.875rem;
	}

	li {
		margin-bottom: 0.5rem;
	}

	.session {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		width: 100%;
		margin-bottom: 0.5rem;
		padding: 0.8rem 1rem;
		border: 1px solid var(--border);
		border-radius: 0.9rem;
		background: var(--surface);
		color: inherit;
		font: inherit;
		text-align: left;
	}

	div.session {
		background: transparent;
	}

	.name {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow-wrap: anywhere;
	}

	.buttons {
		display: flex;
		gap: 0.5rem;
	}

	.buttons button,
	.primary,
	.unpair {
		padding: 0.6rem 1.1rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
	}

	button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--on-accent);
	}

	button:disabled {
		opacity: 0.5;
	}

	.unpair {
		margin-top: 2rem;
		color: var(--muted);
		font-size: 0.875rem;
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

	article {
		overflow-wrap: anywhere;
	}

	.thinking {
		color: var(--muted);
		font-size: 0.875rem;
		white-space: pre-wrap;
	}

	summary,
	.tool {
		margin: 0.5rem 0;
		color: var(--muted);
		font-size: 0.8125rem;
	}

	.tool {
		font-family: ui-monospace, monospace;
	}

	code,
	.text :global(code) {
		padding: 0.1em 0.3em;
		border-radius: 0.3rem;
		background: color-mix(in srgb, var(--muted) 18%, transparent);
		font-family: ui-monospace, monospace;
		font-size: 0.875em;
		overflow-wrap: anywhere;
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

	.text :global(a) {
		color: var(--accent);
	}

	.text :global(:is(h1, h2, h3)) {
		margin: 1.25rem 0 0.5rem;
		font-size: 1.125rem;
	}
</style>
