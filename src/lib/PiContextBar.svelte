<script lang="ts">
	import type { PiInfo } from '#lib/pi-link.ts';

	let { info }: { info: PiInfo } = $props();

	/** The same colors as in the hub window. */
	const COLORS: Record<string, string> = {
		'System prompt': '#64748b',
		'Instruction files': '#8b5cf6',
		'Skill list': '#ec4899',
		'Tool definitions': '#f59e0b',
		'Your messages': '#2563eb',
		'Agent replies': '#10b981',
		Thinking: '#06b6d4',
		'Tool calls and results': '#ef4444',
		'Notes and summaries': '#a16207'
	};

	let context = $derived(info.context);
	let limit = $derived(context ? (context.budget ?? context.window) : 0);
	let folder = $derived(info.cwd.split('/').filter(Boolean).at(-1) ?? info.cwd);

	const count = (tokens: number) =>
		tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k`;
	const color = (name: string) => COLORS[name] ?? 'var(--muted)';
	const started = (time: string) =>
		new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
</script>

<details>
	<summary>
		<span class="line">
			<span>{[folder, info.model].filter(Boolean).join(' · ')}</span>
			{#if context && context.tokens !== null}
				<span>{count(context.tokens)} of {count(limit)} ({Math.round((context.tokens / limit) * 100)}%)</span>
			{/if}
		</span>
		{#if context}
			<span class="bar">
				{#each context.parts as part (part.name)}
					<span
						style:width="{(part.tokens / limit) * 100}%"
						style:background={color(part.name)}
					></span>
				{/each}
			</span>
		{/if}
	</summary>
	{#if context}
		{#if context.tokens === null}
			<p>{count(limit)} token limit; use is known after the next reply.</p>
		{/if}
		<ul>
			{#each context.parts as part (part.name)}
				<li>
					<span class="swatch" style:background={color(part.name)}></span>
					{part.name} ~{count(part.tokens)}
				</li>
			{/each}
		</ul>
		{#if context.budget}
			<p>
				The limit is pi-clm’s budget. The model’s context window is {count(context.window)} tokens.
			</p>
		{/if}
	{/if}
	{#if info.started}<p>Started {started(info.started)}</p>{/if}
	<p>{info.cwd}</p>
</details>

<style>
	details {
		/* It sits in the sticky header, so its open details must leave room for the turn. */
		max-height: 60dvh;
		margin-top: 0.6rem;
		overflow-y: auto;
		color: var(--muted);
		font-size: 0.8125rem;
		overflow-wrap: anywhere;
	}

	summary {
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	.line {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.line span:last-child:not(:first-child) {
		flex-shrink: 0;
	}

	.bar {
		display: flex;
		height: 0.5rem;
		margin-top: 0.4rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--muted) 20%, transparent);
		overflow: hidden;
	}

	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.9rem;
		margin: 0.6rem 0;
		padding: 0;
		list-style: none;
	}

	.swatch {
		display: inline-block;
		width: 0.6rem;
		height: 0.6rem;
		border-radius: 0.15rem;
	}

	p {
		margin: 0.35rem 0;
	}
</style>
