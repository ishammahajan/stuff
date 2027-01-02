<script lang="ts">
	// The people an expense is split with, and what each owes. The parent keeps the
	// drafts and works out the final shares with resolveShares.
	import { onDestroy } from 'svelte';
	import { attached, type SplitTarget } from './attached.svelte.ts';
	import { MAX_PERSON_LENGTH, MAX_SHARES, resolveShares, ruleProblem, toRule, type ShareDraft } from './shares.ts';

	let {
		bill,
		label,
		drafts = $bindable(),
		format
	}: {
		/** The whole bill, or null for a split that covers every bill of a payee. */
		bill: number | null;
		/** What the split is of, shown on the pill. */
		label: string;
		drafts: ShareDraft[];
		format: (amount: number) => string;
	} = $props();

	let resolved = $derived(resolveShares(bill ?? 0, drafts));
	let problem = $derived(bill === null ? ruleProblem(toRule(drafts)) : resolved.problem);
	let symbol = $derived(format(0).replace(/[\d.,\s]/g, ''));

	// Describing the split by voice, with the pill.
	let target: SplitTarget | null = null;
	let working = $state(false);
	let heard = $state('');
	let failure = $state('');

	function describe() {
		const current: SplitTarget = {
			label,
			bill,
			drafts: $state.snapshot(drafts),
			onsend: () => {
				if (target !== current) return;
				working = true;
				heard = failure = '';
			},
			onresult: (result) => {
				// The fields are gone, or a newer recording replaced this one.
				if (target !== current) return;
				working = false;
				if ('problem' in result) failure = result.problem;
				else {
					drafts = result.drafts;
					heard = result.heard;
				}
			}
		};
		target = current;
		working = false;
		attached.describe(current);
	}

	onDestroy(() => {
		if (target && attached.split === target) attached.split = null;
		target = null;
	});

	const add = () => (drafts = [...drafts, { person: '', amount: '', percent: false, settled: false }]);

	/** Enter would press the first button of the form around these fields. */
	const ignoreEnter = (event: KeyboardEvent) => {
		if (event.key === 'Enter') event.preventDefault();
	};

	/** Clears the typed amounts, except of people who have paid back. */
	const evenly = () =>
		(drafts = drafts.map((draft) => (draft.settled ? draft : { ...draft, amount: '', percent: false })));
</script>

<div class="split">
	{#each drafts as draft, i (i)}
		<div class="share">
			<input
				class="person"
				placeholder="Name"
				aria-label="Person"
				autocomplete="off"
				maxlength={MAX_PERSON_LENGTH}
				onkeydown={ignoreEnter}
				bind:value={draft.person}
			/>
			<input
				class="amount"
				inputmode="decimal"
				placeholder={bill === null || draft.percent ? 'Even' : String(resolved.even)}
				aria-label={`Amount ${draft.person || 'this person'} owes`}
				autocomplete="off"
				onkeydown={ignoreEnter}
				bind:value={draft.amount}
			/>
			<button
				type="button"
				class="unit"
				aria-label={draft.percent ? 'Percent. Change to an amount' : 'Amount. Change to percent'}
				onclick={() => (draft.percent = !draft.percent)}>{draft.percent ? '%' : symbol}</button
			>
			<button
				type="button"
				class="remove"
				aria-label={`Remove ${draft.person || 'this person'}`}
				onclick={() => (drafts = drafts.filter((_, other) => other !== i))}>×</button
			>
			{#if draft.settled}<span class="note">Paid back</span>{/if}
		</div>
	{/each}
	<div class="actions">
		<button type="button" onclick={describe} disabled={working}>
			{working ? 'Working it out…' : 'Say the split'}
		</button>
		<button type="button" onclick={add} disabled={drafts.length >= MAX_SHARES}>
			{drafts.length ? 'Add person' : 'Split with someone'}
		</button>
		{#if drafts.some((draft) => draft.amount.trim() && !draft.settled)}
			<button type="button" onclick={evenly}>Split evenly</button>
		{/if}
	</div>
	{#if failure}<p class="problem" role="alert">{failure}</p>{/if}
	{#if heard}<p>Heard: “{heard}”</p>{/if}
	{#if drafts.length > 0}
		{#if problem}
			<p class="problem">{problem}</p>
		{:else if bill !== null}
			<p>Your share: <strong>{format(resolved.own)}</strong> of {format(bill)}</p>
		{/if}
	{/if}
</div>

<style>
	.split {
		display: grid;
		gap: 0.4rem;
	}

	.share {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	input {
		font: inherit;
		color: inherit;
		width: 0;
		min-width: 0;
		padding: 0.4rem 0.6rem;
		border-radius: 0.625rem;
		border: 1px solid var(--border);
		background: var(--surface);
	}

	.person {
		flex: 2 1 0;
	}

	.amount {
		flex: 1 1 0;
		text-align: right;
	}

	button {
		font: inherit;
		font-size: 0.875rem;
		color: inherit;
		background: transparent;
		padding: 0.3rem 0.8rem;
		border-radius: 999px;
		border: 1px solid var(--border);
	}

	button:disabled {
		opacity: 0.6;
	}

	.remove {
		flex: none;
		width: 2.25rem;
		height: 2.25rem;
		padding: 0;
		border: 0;
		font-size: 1.25rem;
		line-height: 1;
		color: var(--muted);
	}

	.unit {
		flex: none;
		min-width: 2.25rem;
		padding: 0.3rem 0;
	}

	.note {
		flex-basis: 100%;
		font-size: 0.8125rem;
		color: var(--muted);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	p {
		margin: 0;
		font-size: 0.875rem;
		color: var(--muted);
	}

	strong {
		color: var(--text);
	}

	.problem {
		color: var(--danger);
	}
</style>
