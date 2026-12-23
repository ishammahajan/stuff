import { error } from '@sveltejs/kit';
import { connectHub, hubUser, readMessage, sendToPhones } from '#lib/server/pi-relay.ts';
import type { RequestHandler } from './$types';

// Used by the Pi hub, which has no session. Its bearer token identifies it.

/** Turns can be long, but not this long. */
const MAX_LENGTH = 15 * 1024 * 1024;

/** The stream of messages from the phone. 401 until a phone has paired. */
export const GET: RequestHandler = async ({ request }) => {
	const userId = await hubUser(request);
	if (!userId) error(401, 'No phone is paired with this hub.');
	return connectHub(userId);
};

/** Passes a message on to the phone. The JSON body is `{ data }`, in base64. */
export const POST: RequestHandler = async ({ request }) => {
	const userId = await hubUser(request);
	if (!userId) error(401, 'No phone is paired with this hub.');
	const data = await readMessage(request, MAX_LENGTH);
	if (!data) error(400, 'data must be base64.');
	sendToPhones(userId, data);
	return new Response(null, { status: 204 });
};
