import { error } from '@sveltejs/kit';
import { pairHub, unpairHub } from '#lib/server/pi-relay.ts';
import type { RequestHandler } from './$types';

/**
 * Pairs the account with a hub. The JSON body is `{ token }`, which the phone derives
 * from the pairing code. The code itself is never sent here.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await request.json().catch(() => null);
	const token = body?.token;
	if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) error(400, 'token is not valid.');
	if (!(await pairHub(locals.account!.id, token))) {
		error(409, 'This laptop is paired with another account.');
	}
	return new Response(null, { status: 204 });
};

/** Ends the pairing and disconnects the hub. */
export const DELETE: RequestHandler = async ({ locals }) => {
	await unpairHub(locals.account!.id);
	return new Response(null, { status: 204 });
};
