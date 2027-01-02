import { error, json } from '@sveltejs/kit';
import { categorizeExpense, changeRecord, settleShare } from '#lib/server/records.ts';
import { loadSettings } from '#lib/server/settings.ts';
import { cleanShares } from '#lib/shares.ts';
import type { RequestHandler } from './$types';

const TYPES = ['expense', 'income'] as const;

/**
 * Changes an expense or an income record from a tap. The JSON body is one of:
 * - `{ action: 'delete', type, localDate }`
 * - `{ action: 'settle', share, person, localDate }`, to mark the expense's share at
 *   index `share`, owed by `person`, as paid back
 * - `{ action: 'categorize', category, shares, previous, localDate }`, to set the
 *   expense's category and shares, where `previous` is the shares before the change
 *
 * Responds with `{ operationId }`, which `POST /api/operations/{id}/undo`
 * takes, or 409 when the record or the share has changed.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	const body = await request.json().catch(() => null);
	const localDate = body?.localDate;
	if (typeof localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
		error(400, 'localDate must be YYYY-MM-DD.');
	}
	let operationId: string | null;
	if (body?.action === 'delete') {
		if (!TYPES.includes(body?.type)) error(400, 'type must be expense or income.');
		operationId = await changeRecord(locals.account!, params.id, body.type, 'delete', localDate);
	} else if (body?.action === 'settle') {
		if (!Number.isInteger(body?.share) || body.share < 0) error(400, 'share must be an index.');
		if (typeof body?.person !== 'string') error(400, 'person must be a name.');
		operationId = await settleShare(locals.account!, params.id, body.share, body.person, localDate);
	} else if (body?.action === 'categorize') {
		const { category } = body;
		const shares = cleanShares(body.shares);
		const previous = cleanShares(body.previous);
		if (!shares || !previous) error(400, 'Check the split: everyone needs a name and an amount.');
		const { budget } = await loadSettings(locals.account!);
		if (category !== null && !budget.categories.some((c) => c.id === category)) {
			error(400, 'That category no longer exists. Reload and try again.');
		}
		operationId = await categorizeExpense(locals.account!, params.id, { category, shares }, previous, localDate);
	} else {
		error(400, 'action must be delete, settle, or categorize.');
	}
	if (!operationId) return json({ message: 'That record has changed. Reload and try again.' }, { status: 409 });
	return json({ operationId });
};
