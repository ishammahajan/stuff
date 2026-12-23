import { error } from '@sveltejs/kit';
import { readMessage, sendToHub } from '#lib/server/pi-relay.ts';
import type { RequestHandler } from './$types';

const MAX_LENGTH = 1024 * 1024;

/**
 * Passes a message from the phone on to the hub. The JSON body is `{ data }`, in base64.
 * Responds with 503 when the hub isn't connected.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const data = await readMessage(request, MAX_LENGTH);
	if (!data) error(400, 'data must be base64, up to 1 MB.');
	if (!sendToHub(locals.account!.id, data)) error(503, 'Your laptop is not connected.');
	return new Response(null, { status: 204 });
};
