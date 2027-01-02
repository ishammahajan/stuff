import { error, json } from '@sveltejs/kit';
import { withDefaults } from '#lib/items.ts';
import { db } from '#lib/server/db/index.ts';
import { applyOperations } from '#lib/server/records.ts';
import { cleanAmount, cleanName, loadSettings } from '#lib/server/settings.ts';
import { cleanShares, sharesFit } from '#lib/shares.ts';
import type { RequestHandler } from './$types';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Adds an expense typed on the Budget screen. The JSON body is `{ title, amount,
 * date, category, shares, localDate }`, where `amount` is the whole bill and `shares`
 * holds the other people's parts. Responds with `{ operationId }`, which
 * `POST /api/operations/{id}/undo` takes.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const account = locals.account!;
	const body = await request.json().catch(() => null);
	const { date, localDate, category } = body ?? {};
	if (typeof localDate !== 'string' || !ISO_DATE.test(localDate)) {
		error(400, 'localDate must be YYYY-MM-DD.');
	}
	if (typeof date !== 'string' || !ISO_DATE.test(date) || Number.isNaN(Date.parse(date))) {
		error(400, 'Give a date.');
	}
	const title = typeof body.title === 'string' ? cleanName(body.title, 200) : null;
	if (!title) error(400, 'Say what it was for, in up to 200 characters.');
	const amount = cleanAmount(body.amount);
	if (!amount) error(400, 'Give an amount above 0.');
	const shares = cleanShares(body.shares);
	if (!shares || !sharesFit(shares, amount)) error(400, 'Check the split: it must fit the bill.');
	const { budget } = await loadSettings(account);
	if (category !== null && !budget.categories.some((c) => c.id === category)) {
		error(400, 'That category no longer exists. Reload and try again.');
	}
	const fields = withDefaults({ title, amount, date, category, shares });
	const [operationId] = await db.transaction((tx) =>
		applyOperations(tx, account, null, [{ action: 'create', type: 'expense', fields }], localDate)
	);
	return json({ operationId });
};
