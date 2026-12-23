// Passes messages between a user's Pi hub and their phone. The messages are encrypted
// with keys this server never has. They are held only while being passed on, and never
// stored or logged. The streams live in this process, so the app must run as one instance.
import { eq } from 'drizzle-orm';
import { db } from './db/index.ts';
import { piHubs } from './db/schema.ts';
import { sha256Hex } from './crypto.ts';

/** The hub treats 60 s of silence as a dead connection, and proxies drop idle ones. */
const KEEP_ALIVE_MS = 20_000;

interface Client {
	write(text: string): void;
	close(): void;
}

const hubs = new Map<string, Client>();
const phones = new Map<string, Set<Client>>();

/** An event stream response. `onOpen` gets its client, and `onClose` runs once it ends. */
function eventStream(onOpen: (client: Client) => void, onClose: (client: Client) => void): Response {
	const encoder = new TextEncoder();
	let client: Client;
	let timer: ReturnType<typeof setInterval>;
	let open = true;
	const ended = () => {
		if (!open) return;
		open = false;
		clearInterval(timer);
		onClose(client);
	};
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			client = {
				write: (text) => {
					if (open) controller.enqueue(encoder.encode(text));
				},
				close: () => {
					if (!open) return;
					ended();
					controller.close();
				}
			};
			timer = setInterval(() => client.write(':\n\n'), KEEP_ALIVE_MS);
			// Sends the headers through any proxy at once.
			client.write(':\n\n');
			onOpen(client);
		},
		cancel: ended
	});
	return new Response(body, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-store, no-transform',
			'X-Accel-Buffering': 'no'
		}
	});
}

function tellPhones(userId: string, text: string): void {
	for (const phone of phones.get(userId) ?? []) phone.write(text);
}

const hubEvent = (online: boolean) => `event: hub\ndata: ${online ? 'online' : 'offline'}\n\n`;

/** The user whose hub sent this request, from its bearer token, or null. */
export async function hubUser(request: Request): Promise<string | null> {
	const token = /^Bearer ([\w-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1];
	if (!token) return null;
	const [row] = await db
		.select({ userId: piHubs.userId })
		.from(piHubs)
		.where(eq(piHubs.tokenHash, sha256Hex(token)));
	return row?.userId ?? null;
}

export function connectHub(userId: string): Response {
	return eventStream(
		(client) => {
			// A hub that reconnects can arrive before its old connection is seen to end.
			const previous = hubs.get(userId);
			hubs.set(userId, client);
			previous?.close();
			tellPhones(userId, hubEvent(true));
		},
		(client) => {
			if (hubs.get(userId) !== client) return;
			hubs.delete(userId);
			tellPhones(userId, hubEvent(false));
		}
	);
}

export function connectPhone(userId: string): Response {
	return eventStream(
		(client) => {
			const connected = phones.get(userId) ?? new Set();
			phones.set(userId, connected.add(client));
			client.write(hubEvent(hubs.has(userId)));
		},
		(client) => {
			const connected = phones.get(userId);
			connected?.delete(client);
			if (connected?.size === 0) phones.delete(userId);
		}
	);
}

export function sendToPhones(userId: string, data: string): void {
	tellPhones(userId, `data: ${data}\n\n`);
}

/** Returns false when the hub isn't connected. */
export function sendToHub(userId: string, data: string): boolean {
	const hub = hubs.get(userId);
	hub?.write(`data: ${data}\n\n`);
	return hub !== undefined;
}

/**
 * Lets the hub with this token talk to the user's phone, in place of any earlier hub.
 * Returns false when the hub is paired with another account.
 */
export async function pairHub(userId: string, token: string): Promise<boolean> {
	const tokenHash = sha256Hex(token);
	const [existing] = await db.select().from(piHubs).where(eq(piHubs.tokenHash, tokenHash));
	if (existing) return existing.userId === userId;
	await db
		.insert(piHubs)
		.values({ userId, tokenHash })
		.onConflictDoUpdate({ target: piHubs.userId, set: { tokenHash, createdAt: new Date() } });
	hubs.get(userId)?.close();
	return true;
}

export async function unpairHub(userId: string): Promise<void> {
	await db.delete(piHubs).where(eq(piHubs.userId, userId));
	hubs.get(userId)?.close();
}

/**
 * The encrypted message in a `{ data }` JSON body, or null when it is missing or longer
 * than `max`. Only base64 passes, so a message can't break out of its event line.
 */
export async function readMessage(request: Request, max: number): Promise<string | null> {
	const body = await request.json().catch(() => null);
	const data = body?.data;
	return typeof data === 'string' && data.length <= max && /^[A-Za-z0-9+/]+={0,2}$/.test(data)
		? data
		: null;
}
