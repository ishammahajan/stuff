// Splitting an expense with other people. Shared by the server and the Budget screen.
import type { RuleShare, Share } from './items.ts';

export const MAX_SHARES = 20;
export const MAX_PERSON_LENGTH = 60;

const cents = (value: number) => Math.round(value * 100);

/** Well-formed shares, or null when any is malformed, so a bad list never replaces a good one. */
export function cleanShares(raw: unknown): Share[] | null {
	if (!Array.isArray(raw) || raw.length > MAX_SHARES) return null;
	const shares: Share[] = [];
	for (const item of raw) {
		if (typeof item !== 'object' || item === null) return null;
		const { person, amount, settled } = item as Record<string, unknown>;
		const name =
			typeof person === 'string'
				? person.replace(/\s+/g, ' ').trim().slice(0, MAX_PERSON_LENGTH)
				: '';
		if (!name || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null;
		shares.push({ person: name, amount: cents(amount) / 100, settled: settled === true });
	}
	return shares;
}

/** Whether the shares come to no more than the bill. */
export function sharesFit(shares: Share[], bill: number | null): boolean {
	return shares.reduce((sum, share) => sum + cents(share.amount), 0) <= cents(bill ?? 0);
}

/** A share while it is being typed. */
export interface ShareDraft {
	person: string;
	/** Left empty, the person gets an even part of what the typed amounts leave. */
	amount: string;
	/** Whether the amount is a percentage of the bill. */
	percent: boolean;
	settled: boolean;
}

export const toDrafts = (shares: Share[]): ShareDraft[] =>
	shares.map((share) => ({ ...share, amount: String(share.amount), percent: false }));

export const ruleToDrafts = (split: RuleShare[]): ShareDraft[] =>
	split.map((share) => ({ ...share, amount: String(share.amount ?? ''), settled: false }));

const cleanPerson = (person: string) => person.replace(/\s+/g, ' ').trim();

/** What was typed as an amount: a number, null when empty, or NaN when it isn't one. */
const typedAmount = (text: string) =>
	text.trim() ? Number(text.replace(/[,\s]/g, '')) : null;

export const toRule = (drafts: ShareDraft[]): RuleShare[] =>
	drafts.map(({ person, amount, percent }) => ({
		person: cleanPerson(person),
		amount: typedAmount(amount),
		percent
	}));

/** Why a split can't be kept for every bill of a payee, or null. */
export function ruleProblem(split: RuleShare[]): string | null {
	if (split.some(({ amount }) => amount !== null && !(Number.isFinite(amount) && amount > 0))) {
		return 'Each share must be an amount above 0.';
	}
	const percent = split.reduce((sum, share) => sum + (share.percent ? (share.amount ?? 0) : 0), 0);
	if (percent > 100) return 'The shares come to more than the bill.';
	return split.some((share) => !share.person) ? 'Give everyone a name.' : null;
}

/** A well-formed split for a rule, or null. */
export function cleanRuleSplit(raw: unknown): RuleShare[] | null {
	if (!Array.isArray(raw) || raw.length > MAX_SHARES) return null;
	const split: RuleShare[] = [];
	for (const item of raw) {
		const { person, amount, percent } = (item ?? {}) as Record<string, unknown>;
		if (typeof person !== 'string' || (amount !== null && typeof amount !== 'number')) return null;
		split.push({
			person: cleanPerson(person).slice(0, MAX_PERSON_LENGTH),
			amount,
			percent: percent === true
		});
	}
	return ruleProblem(split) ? null : split;
}

export interface ResolvedShares {
	shares: Share[];
	/** What an empty amount stands for. */
	even: number;
	/** What is left for the user. */
	own: number;
	/** Why the split can't be saved, or null. */
	problem: string | null;
}

/**
 * Works out a typed split. People without an amount divide what is left evenly with
 * the user, who takes the odd paisa.
 */
export function resolveShares(bill: number, drafts: ShareDraft[]): ResolvedShares {
	const typed = drafts.map(({ amount, percent }) => {
		const value = typedAmount(amount);
		return value === null ? null : cents(percent ? (bill * value) / 100 : value);
	});
	const bad = typed.some((value) => value !== null && !(Number.isFinite(value) && value > 0));
	const left = cents(bill) - typed.reduce<number>((sum, value) => sum + (value || 0), 0);
	const open = typed.filter((value) => value === null).length;
	const even = Math.max(0, Math.floor(left / (open + 1)));
	const shares = drafts.map((draft, i) => ({
		person: cleanPerson(draft.person),
		amount: (typed[i] ?? even) / 100,
		settled: draft.settled
	}));
	let problem: string | null = null;
	if (bad) problem = 'Each share must be an amount above 0.';
	else if (left < 0 || (open > 0 && even === 0)) problem = 'The shares come to more than the bill.';
	else if (shares.some((share) => !share.person)) problem = 'Give everyone a name.';
	return { shares, even: even / 100, own: Math.max(0, left - even * open) / 100, problem };
}
