<script lang="ts">
	// Changes what a statement rule does with a payee's rows, including their split.
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import type { Category, StatementRule } from './items.ts';
	import { ruleProblem, ruleToDrafts, toRule, type ShareDraft } from './shares.ts';
	import SplitFields from './SplitFields.svelte';

	let {
		rule,
		categories,
		format,
		onclose
	}: {
		rule: StatementRule;
		categories: Category[];
		format: (amount: number) => string;
		onclose: () => void;
	} = $props();

	// The form starts from the rule and then belongs to the user.
	const initial = untrack(() => ({
		choice:
			rule.action !== 'category'
				? rule.action
				: categories.some((c) => c.id === rule.category)
					? `category:${rule.category}`
					: '',
		drafts: ruleToDrafts(rule.split ?? [])
	}));
	let choice = $state(initial.choice);
	let drafts = $state<ShareDraft[]>(initial.drafts);
	let saving = $state(false);
	let problem = $state('');

	let splittable = $derived(choice.startsWith('category:'));
	let split = $derived(toRule(drafts));
</script>

<form
	method="POST"
	action="?/saveRule"
	use:enhance={() => {
		saving = true;
		problem = '';
		return async ({ result, update }) => {
			saving = false;
			if (result.type === 'failure') {
				problem = String(result.data?.message ?? 'That did not save.');
				return;
			}
			await update({ reset: false });
			if (result.type === 'success') onclose();
		};
	}}
>
	<input type="hidden" name="id" value={rule.id} />
	<select name="choice" required aria-label={`What ${rule.payee} is`} bind:value={choice}>
		<option value="" disabled>Choose…</option>
		{#if rule.direction === 'debit'}
			{#each categories as category (category.id)}
				<option value={`category:${category.id}`}>{category.name}</option>
			{/each}
			<option value="ignore">Not spending (a transfer)</option>
		{:else}
			<option value="income">Income</option>
			<option value="ignore">Not income (a refund or transfer)</option>
		{/if}
	</select>
	{#if splittable}
		<input type="hidden" name="split" value={JSON.stringify(split)} />
		<SplitFields bill={null} label={`every ${rule.payee} bill`} bind:drafts {format} />
	{/if}
	<p>Applies to rows imported from now on.</p>
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	<div class="buttons">
		<button
			class="primary"
			disabled={saving || !choice || (splittable && ruleProblem(split) !== null)}
			>{saving ? 'Saving…' : 'Save'}</button
		>
		<button type="button" onclick={onclose}>Cancel</button>
	</div>
</form>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.5rem;
	}

	select {
		font: inherit;
		color: inherit;
		min-width: 0;
		padding: 0.45rem 0.6rem;
		border-radius: 0.625rem;
		border: 1px solid var(--border);
		background: var(--surface);
	}

	p {
		margin: 0;
		font-size: 0.875rem;
		color: var(--muted);
	}

	.problem {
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
