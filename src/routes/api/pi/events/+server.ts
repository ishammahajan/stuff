import { connectPhone } from '#lib/server/pi-relay.ts';
import type { RequestHandler } from './$types';

/**
 * The phone's stream: `hub` events say whether the hub is `online` or `offline`, and
 * the other events are encrypted messages from it.
 */
export const GET: RequestHandler = ({ locals }) => connectPhone(locals.account!.id);
