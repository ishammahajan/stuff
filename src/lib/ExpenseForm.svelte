<script lang="ts">
	// Adds an expense, or changes the category and the split of an existing one.
	import { untrack } from 'svelte';
	import { localDate, type Category, type MoneyView, type Share } from './items.ts';
	import { resolveShares, toDrafts, type ShareDraft } from './shares.ts';
	import SplitFields from './SplitFields.svelte';

	export interface ExpenseValues {
		title: string;
		amount: number | null;
		date: string;
		category: string | null;
		shares: Share[];
	}

	let {
		record = null,
		categories,
		format,
		onsave,
		oncancel
	}: {
		/** The expense to change, or null to add one. */
		record?: MoneyView | null;
		categories: Category[];
		format: (amount: number) => string;
		/** Saves, and returns what went wrong, or null. */
		onsave: (values: ExpenseValues) => Promise<string | null>;
		oncancel: () => void;
	} = $props();

	// The form starts from the record and then belongs to the user.
	const initial = untrack(() => ({
		category: categories.some((c) => c.id === record?.category) ? record!.category! : '',
		drafts: toDrafts(record?.shares ?? [])
	}));
	let title = $state('');
	let amountText = $state('');
	let date = $state(localDate());
	let category = $state(initial.category);
	let drafts = $state<ShareDraft[]>(initial.drafts);
	let saving = $state(false);
	let problem = $state<string | null>(null);

	let amount = $derived(
		record
			? record.amount
			: Math.round(Number(amountText.replace(/[,\s]/g, '')) * 100) / 100 || null
	);
	let billed = $derived(amount !== null && amount > 0);
	let resolved = $derived(resolveShares(amount ?? 0, drafts));
	let ready = $derived(
		(record !== null || (title.trim() !== '' && billed && date !== '')) &&
			(drafts.length === 0 || resolved.problem === null)
	);

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!ready || saving) return;
		saving = true;
		problem = await onsave({
			title: title.trim(),
			amount,
			date,
			category: category || null,
			shares: resolved.shares
		});
		saving = false;
	}
</script>

<form onsubmit={submit}>
	{#if !record}
		<input placeholder="What it was for" aria-label="What it was for" maxlength="200" bind:value={title} />
		<div class="pair">
			<input inputmode="decimal" placeholder="Amount" aria-label="Amount" bind:value={amountText} />
			<input type="date" aria-label="Date" bind:value={date} />
		</div>
	{/if}
	<select aria-label="Category" bind:value={category}>
		<option value="">Uncategorised</option>
		{#each categories as option (option.id)}
			<option value={option.id}>{option.name}</option>
		{/each}
	</select>
	{#if billed || drafts.length > 0}
		<SplitFields bill={amount ?? 0} label={record?.title ?? (title.trim() || 'this expense')} bind:drafts {format} />
	{/if}
	{#if problem}<p role="alert">{problem}</p>{/if}
	<div class="buttons">
		<button class="primary" disabled={!ready || saving}>{saving ? 'Saving…' : 'Save'}</button>
		<button type="button" onclick={oncancel}>Cancel</button>
	</div>
</form>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.5rem;
	}

	input,
	select {
		font: inherit;
		color: inherit;
		min-width: 0;
		padding: 0.45rem 0.6rem;
		border-radius: 0.625rem;
		border: 1px solid var(--border);
		background: var(--surface);
	}

	.pair {
		display: flex;
		gap: 0.5rem;
	}

	.pair input {
		flex: 1 1 0;
		width: 0;
	}

	p {
		margin: 0;
		color: var(--danger);
	}

	.buttons {
		display: flex;
		gap: 0.5rem;
	}

	button {
		font: inherit;
		font-size: 0.875rem;
		color: inherit;
		background: transparent;
		padding: 0.35rem 0.9rem;
		border-radius: 999px;
		border: 1px solid var(--border);
	}

	.primary {
		border-color: transparent;
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
	}

	.primary:disabled {
		opacity: 0.6;
	}
</style>
