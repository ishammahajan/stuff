<script lang="ts">
	import { onMount } from 'svelte';
	import { browser } from '$app/env';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		isSecret,
		loadKeys,
		pair,
		PiLink,
		PROTOCOL_VERSION,
		unpair,
		type PiProject,
		type PiSession,
		type PiView
	} from '#lib/pi-link.ts';
	import type { PiFile } from '#lib/pi-files.ts';
	import { compareUnits } from '#lib/pi-units.ts';
	import PiBrowser from '#lib/PiBrowser.svelte';
	import PiFileViewer from '#lib/PiFileViewer.svelte';
	import PiContextBar from '#lib/PiContextBar.svelte';
	import PiTurnView, { type PiDraft } from '#lib/PiTurnView.svelte';

	const STATUS = {
		starting: 'Starting',
		idle: 'Idle',
		working: 'Working',
		waiting: 'Waiting',
		stopping: 'Stopping',
		stopped: ''
	};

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
	/** The laptop's project folders; null until the laptop sends them. */
	let projects = $state<PiProject[] | null>(null);
	let folder = $state('');
	/** The hub's protocol version, once it is connected. */
	let version = $state<number | null>(null);
	/** What the open session shows; null until it arrives. */
	let view = $state.raw<PiView | null>(null);
	/** Unsent replies and comments by session, kept while the page is open. */
	let drafts = $state<Record<string, PiDraft>>({});
	let busy = $state(false);
	let message = $state('');
	let notice = $state('');
	let link = $state.raw<PiLink>();

	let openId = $derived(page.state.piSession);
	let session = $derived(sessions?.find(({ id }) => id === openId));
	let waiting = $derived(sessions?.filter(({ status }) => status === 'waiting') ?? []);
	let others = $derived(sessions?.filter(({ status }) => status !== 'waiting') ?? []);
	let title = $derived(view?.info?.name || view?.info?.firstMessage || session?.name || 'Pi');

	function connect(keys: ConstructorParameters<typeof PiLink>[0]) {
		link?.close();
		link = new PiLink(keys, {
			onOnline: (value) => (online = value),
			onVersion: (value) => (version = value),
			onSessions(value) {
				sessions = value;
				// It is back, for example after the hub restarted.
				if (view?.state === 'gone' && value.some(({ id }) => id === openId)) link?.rewatch();
			}
		});
		paired = true;
		online = null;
		sessions = null;
		projects = null;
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

	/** Connects again, which also loads the lists or the open session again. Drafts stay. */
	function refresh() {
		message = '';
		online = null;
		link?.connect();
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
			projects = null;
		});

	async function show(id: string) {
		message = '';
		notice = '';
		await goto('/pi', { state: { piSession: id }, shallow: true });
		scrollTo(0, 0);
	}

	/** Shows a file over the session or the file browser. Going back closes it. */
	const onfile = (piFile: PiFile) =>
		void goto('/pi', { state: { ...page.state, piFile }, shallow: true });

	/** Shows a folder in the file browser. Going back returns to the one before it. */
	function browse(root: string, path: string) {
		const depth = (page.state.piBrowse?.depth ?? 0) + 1;
		void goto('/pi', { state: { piSession: openId, piBrowse: { root, path, depth } }, shallow: true });
	}

	/** Asks the hub to do something with a session or folder. */
	async function act(action: Record<string, unknown>) {
		const result = await link!.request({ type: 'action', ...action });
		if (result.status >= 300) throw new Error(result.message ?? 'The laptop refused this.');
		return result;
	}

	/** Shows a session, and starts it first when it is not running. */
	const open = (id: string, status: string) =>
		status === 'stopped' ? start({ action: 'open', session: id }) : show(id);

	const start = (action: { action: 'open'; session: string } | { action: 'new'; folder: string }) =>
		run(async () => {
			const { session: id } = await act(action);
			if (id) await show(id);
		});

	const stop = (id: string) =>
		run(async () => {
			await act({ action: 'stop', session: id });
			await loadProjects();
		});

	const remove = (id: string, label: string) =>
		run(async () => {
			const question = `Delete the session “${label}”? Its file moves to the trash when the laptop has the trash command.`;
			if (!confirm(question)) return;
			await act({ action: 'delete', session: id });
			await loadProjects();
		});

	const addFolder = () =>
		run(async () => {
			await act({ action: 'add', folder: folder.trim() });
			folder = '';
			await loadProjects();
		});

	async function loadProjects() {
		const result = await link?.request({ type: 'projects' });
		if (result?.projects) projects = result.projects;
	}

	// The projects change with the running sessions, so they load again with that list.
	$effect(() => {
		if (sessions && !openId) loadProjects().catch(() => {});
	});

	function onView(id: string, value: PiView) {
		const draft = (drafts[id] ??= { reply: '', comments: [] });
		if (value.open && value.open !== draft.open) {
			// The turn was answered elsewhere. Its unsent comments move to the reply.
			const unsent = annotationsOf(draft).map(({ quote, comment }) => {
				return `${quote.replace(/^/gm, '> ')}\n\n${comment}`;
			});
			draft.reply = [...unsent, draft.reply].filter(Boolean).join('\n\n');
			draft.comments = [];
			draft.open = value.open;
			notice = '';
		}
		view = value;
	}

	// Follows the session that is open. Going back clears it.
	$effect(() => {
		const id = openId;
		view = null;
		notice = '';
		if (!id || !link) return;
		return link.watch(id, (value) => onView(id, value));
	});

	/** The written comments, in the order of the turn. */
	const annotationsOf = ({ comments }: PiDraft) =>
		comments
			.filter(({ text }) => text.trim())
			.sort((a, b) => compareUnits(a.unit, b.unit))
			.map(({ quote, text }) => ({ quote, comment: text.trim() }));

	const send = () =>
		run(async () => {
			if (!openId || !link || !view?.open) return;
			const draft = drafts[openId];
			const result = await link.request({
				type: 'reply',
				turnId: view.open,
				reply: draft.reply.trim(),
				annotations: annotationsOf(draft)
			});
			if (result.status >= 300) throw new Error(result.message ?? 'The reply was not delivered.');
			draft.reply = '';
			draft.comments = [];
			// 202: Pi was busy, so the reply waits in its editor on the laptop.
			notice = result.status === 200 ? 'Sent.' : (result.message ?? 'Delivered.');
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

<!-- The actions are past the right edge, and a left swipe scrolls them into view. -->
{#snippet row(id: string, label: string, detail: string, status: keyof typeof STATUS, card: boolean)}
	<div class="row" class:card>
		<button class="open" disabled={busy || status === 'stopping'} onclick={() => open(id, status)}>
			<span class="name">{label}</span>
			<span class="muted">{detail}</span>
		</button>
		<div class="actions">
			{#if status !== 'stopped' && status !== 'stopping'}
				<button class="small" aria-label="Stop {label}" disabled={busy} onclick={() => stop(id)}>
					Stop
				</button>
			{/if}
			<button
				class="small danger"
				aria-label="Delete {label}"
				disabled={busy}
				onclick={() => remove(id, label)}
			>
				Delete
			</button>
		</div>
	</div>
{/snippet}

<main>
	<header>
		<div class="line">
			{#if openId}
				<button class="back" onclick={() => history.back()}>‹ Pi</button>
			{:else}
				<a class="back" href="/">‹ Stuff</a>
			{/if}
			{#if openId && view?.info}
				{@const { cwd } = view.info}
				<button class="small files" onclick={() => browse(cwd, cwd)}>Files</button>
			{/if}
			{#if paired}
				<span class="state" class:online>
					{online === null ? 'Connecting…' : online ? 'Laptop connected' : 'Laptop not connected'}
				</span>
				<button class="small refresh" aria-label="Refresh" disabled={busy} onclick={refresh}>↻</button>
			{/if}
		</div>
		{#if openId && view?.info}<PiContextBar info={view.info} />{/if}
	</header>

	{#if version !== null && version !== PROTOCOL_VERSION}
		<p class="error" role="alert">
			{version < PROTOCOL_VERSION
				? 'The hub on your laptop is older than this page. Update Pi Workbench there and restart the hub.'
				: 'This page is older than the hub on your laptop. Reload it, or deploy the newest Stuff.'}
			{#if version > PROTOCOL_VERSION}
				<button class="small" onclick={() => location.reload()}>Reload</button>
			{/if}
		</p>
	{/if}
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
		<h1>{title}</h1>
		{#if view?.state === 'gone'}
			<p>
				This session is not running.
				<button
					class="small"
					disabled={busy}
					onclick={() => openId && start({ action: 'open', session: openId })}>Resume</button
				>
			</p>
		{/if}
		{#if view && link && drafts[openId]}
			{#key openId}
				<PiTurnView {view} bind:draft={drafts[openId]} {link} {busy} onsend={send} {onfile} />
			{/key}
		{:else if !message}
			<p class="muted">Loading…</p>
		{/if}
	{:else if paired}
		<h1>Pi</h1>
		{#if sessions}
			<section>
				<h2>Waiting for you</h2>
				{#each waiting as item (item.id)}
					{@render row(item.id, item.name, `${item.folder} · ${since(item.waitingSince)}`, item.status, true)}
				{:else}
					<p class="muted">No turns are waiting.</p>
				{/each}
			</section>
			{#if others.length}
				<section>
					<h2>Running</h2>
					{#each others as item (item.id)}
						{@render row(item.id, item.name, `${item.folder} · ${STATUS[item.status]}`, item.status, true)}
					{/each}
				</section>
			{/if}
			{#if projects}
				<section>
					<h2>Projects</h2>
					{#each projects as project (project.path)}
						<details class="project">
							<summary>{project.name} <span class="muted">{project.sessions.length || ''}</span></summary>
							<button
								class="small"
								disabled={busy}
								onclick={() => start({ action: 'new', folder: project.path })}>New session</button
							>
							{#each project.sessions as item (item.id)}
								{@const label = item.name || item.firstMessage || 'New session'}
								{@const detail = [STATUS[item.status], since(item.modified)].filter(Boolean).join(' · ')}
								{@render row(item.id, label, detail, item.status, false)}
							{/each}
						</details>
					{/each}
					<form
						onsubmit={(event) => {
							event.preventDefault();
							void addFolder();
						}}
					>
						<input
							aria-label="Project folder"
							placeholder="Add a folder, such as ~/notes"
							autocapitalize="off"
							autocorrect="off"
							spellcheck="false"
							bind:value={folder}
						/>
						<button class="small" disabled={busy || !folder.trim()}>Add</button>
					</form>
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

{#if page.state.piBrowse && link}
	{@const { root, path, depth } = page.state.piBrowse}
	{#key root}
		<PiBrowser
			{link}
			{root}
			{path}
			onfolder={(folder) => browse(root, folder)}
			onfile={(file) => onfile({ path: file })}
			onback={() => history.back()}
			onclose={() => history.go(-depth)}
		/>
	{/key}
{/if}

{#if page.state.piFile && link}
	{#key page.state.piFile}
		<PiFileViewer {link} {...page.state.piFile} onclose={() => history.back()} />
	{/key}
{/if}

<style>
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 0 1rem;
	}

	header {
		position: sticky;
		top: 0;
		/* Above swiped units, and below the dictation pill. */
		z-index: 5;
		margin: 0 -1rem 1rem;
		padding: 1rem 1rem 0.6rem;
		border-bottom: 1px solid var(--border);
		background: var(--bg);
	}

	.line {
		display: flex;
		align-items: center;
		justify-content: space-between;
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

	.state {
		margin-left: auto;
	}

	.refresh {
		margin: -0.25rem 0 -0.25rem 0.75rem;
		padding: 0.2rem 0.8rem;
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

	.row {
		display: flex;
		align-items: center;
		margin-bottom: 0.5rem;
		overflow: auto hidden;
		overscroll-behavior-x: contain;
		scroll-snap-type: x mandatory;
		scrollbar-width: none;
	}

	.card {
		border: 1px solid var(--border);
		border-radius: 0.9rem;
		background: var(--surface);
	}

	.actions {
		display: flex;
		flex-shrink: 0;
		gap: 0.5rem;
		padding: 0 0.5rem;
		scroll-snap-align: end;
	}

	.project {
		border-top: 1px solid var(--border);
	}

	.project summary {
		padding: 0.75rem 0;
	}

	.project > .small {
		margin-bottom: 0.5rem;
	}

	form {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}

	.open {
		display: flex;
		flex: 0 0 100%;
		flex-direction: column;
		gap: 0.2rem;
		min-width: 0;
		padding: 0.5rem 0;
		scroll-snap-align: start;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
	}

	.card .open {
		padding: 0.8rem 1rem;
	}

	/* With a mouse there is no swipe, so the actions are always in view. */
	@media (hover: hover) {
		.open {
			flex: 1;
		}
	}

	.small {
		flex-shrink: 0;
		padding: 0.4rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 0.875rem;
	}

	.files {
		margin: -0.25rem auto -0.25rem 0.75rem;
		padding: 0.2rem 0.8rem;
	}

	.danger {
		border-color: var(--danger);
		color: var(--danger);
	}

	input {
		flex: 1;
		min-width: 0;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.75rem;
		background: var(--surface);
		color: inherit;
		font: inherit;
		font-size: 1rem;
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

	code {
		padding: 0.1em 0.3em;
		border-radius: 0.3rem;
		background: color-mix(in srgb, var(--muted) 18%, transparent);
		font-family: ui-monospace, monospace;
		font-size: 0.875em;
		overflow-wrap: anywhere;
	}
</style>
