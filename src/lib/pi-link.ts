// The phone's half of the link to the Pi hub. The hub's half, `hub/remote.ts` in the Pi
// Workbench repository, describes the protocol. The two must change together.
//
// The pairing code holds a secret that only the phone and the hub ever have. The keys
// made from it are kept in IndexedDB in a form that scripts can use but not read out.

export interface PiSession {
	id: string;
	name: string;
	folder: string;
	status: 'starting' | 'idle' | 'working' | 'waiting';
	/** Both are set while the session waits for a reply. */
	waitingSince?: number;
	turnId?: string;
}

export type PiBlock =
	| { kind: 'text' | 'thinking'; text: string }
	| { kind: 'tool'; name: string; isError: boolean };

export interface PiTurn {
	id: string;
	blocks: PiBlock[];
}

/** The hub's answer to a request. `status` follows HTTP. */
export interface PiResult {
	status: number;
	message?: string;
	sessions?: PiSession[];
	turn?: PiTurn;
}

/** Progress of a dictation. `text` is everything heard so far. */
export interface PiDictation {
	dictation: string;
	text?: string;
	notice?: string;
	/** The dictation is over, and `text` is final. */
	done?: boolean;
	error?: string;
}

interface Keys {
	toHub: CryptoKey;
	toPhone: CryptoKey;
}

interface Message extends Record<string, unknown> {
	id: string;
	at: number;
	type: string;
}

const MAX_AGE_MS = 5 * 60_000;
/** A reply can take the hub up to a few seconds to hand to Pi. */
const ANSWER_MS = 20_000;

export function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** Whether this looks like the secret in a pairing link. */
export const isSecret = (text: string) => /^[\w-]{43}$/.test(text);

async function deriveKeys(secret: string): Promise<Keys & { token: string }> {
	const raw = fromBase64(secret.replaceAll('-', '+').replaceAll('_', '/'));
	const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey', 'deriveBits']);
	const hkdf = (info: string) => ({
		name: 'HKDF',
		hash: 'SHA-256',
		salt: new Uint8Array(),
		info: new TextEncoder().encode(info)
	});
	const key = (info: string, use: KeyUsage) =>
		crypto.subtle.deriveKey(hkdf(info), base, { name: 'AES-GCM', length: 256 }, false, [use]);
	const token = await crypto.subtle.deriveBits(hkdf('pi-link hub token'), base, 256);
	return {
		toHub: await key('pi-link to hub', 'encrypt'),
		toPhone: await key('pi-link to phone', 'decrypt'),
		token: toBase64(new Uint8Array(token))
			.replaceAll('+', '-')
			.replaceAll('/', '_')
			.replaceAll('=', '')
	};
}

/** Runs one request on the key store. */
async function keyStore<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const opening = indexedDB.open('pi-link', 1);
	opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
	const database = await new Promise<IDBDatabase>((resolve, reject) => {
		opening.onsuccess = () => resolve(opening.result);
		opening.onerror = () => reject(opening.error);
	});
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = database.transaction('keys', mode);
			const request = run(transaction.objectStore('keys'));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = () => reject(transaction.error);
		});
	} finally {
		database.close();
	}
}

export const loadKeys = (): Promise<Keys | undefined> =>
	keyStore('readonly', (store) => store.get('hub'));

async function check(response: Response): Promise<void> {
	if (response.ok) return;
	const body = await response.json().catch(() => null);
	throw new Error(body?.message ?? body?.error ?? `Stuff failed (${response.status}).`);
}

/** Pairs this phone using the secret from the pairing link. Throws with a message to show. */
export async function pair(secret: string): Promise<Keys> {
	const { token, ...keys } = await deriveKeys(secret);
	await check(
		await fetch('/api/pi/pair', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token })
		})
	);
	await keyStore('readwrite', (store) => store.put(keys, 'hub'));
	return keys;
}

/** Ends the pairing for the whole account, and forgets the keys on this phone. */
export async function unpair(): Promise<void> {
	await check(await fetch('/api/pi/pair', { method: 'DELETE' }));
	await keyStore('readwrite', (store) => store.delete('hub'));
}

/** A live connection to the hub, through the relay. */
export class PiLink {
	/** Called with the progress of a dictation, while there is one. */
	onDictation: ((message: PiDictation) => void) | undefined;
	#keys: Keys;
	#onOnline: (online: boolean) => void;
	#onSessions: (sessions: PiSession[]) => void;
	#events: EventSource | undefined;
	#pending = new Map<string, (result: PiResult) => void>();
	/** When the newest session list was made, so an older one never replaces it. */
	#listedAt = 0;

	constructor(
		keys: Keys,
		onOnline: (online: boolean) => void,
		onSessions: (sessions: PiSession[]) => void
	) {
		this.#keys = keys;
		this.#onOnline = onOnline;
		this.#onSessions = onSessions;
	}

	/** Connects, or reconnects: a phone can drop the stream while the page is in the background. */
	connect(): void {
		this.close();
		const events = new EventSource('/api/pi/events');
		this.#events = events;
		events.addEventListener('hub', (event) => {
			const online = event.data === 'online';
			this.#onOnline(online);
			if (online) this.request({ type: 'sync' }).catch(() => {});
		});
		events.onmessage = (event) => void this.#receive(event.data);
		events.onerror = () => this.#onOnline(false);
	}

	close(): void {
		this.#events?.close();
		this.#events = undefined;
	}

	async #receive(data: string): Promise<void> {
		let message: Message;
		try {
			const bytes = fromBase64(data);
			const plain = await crypto.subtle.decrypt(
				{ name: 'AES-GCM', iv: bytes.subarray(0, 12) },
				this.#keys.toPhone,
				bytes.subarray(12)
			);
			message = JSON.parse(new TextDecoder().decode(plain));
		} catch {
			// Altered, or meant for a phone paired with another code.
			return;
		}
		if (Math.abs(Date.now() - message.at) > MAX_AGE_MS) return;
		if (Array.isArray(message.sessions) && message.at >= this.#listedAt) {
			this.#listedAt = message.at;
			this.#onSessions(message.sessions);
		}
		if (message.type === 'result') {
			this.#pending.get(String(message.request))?.(message as unknown as PiResult);
		}
		if (message.type === 'dictation') this.onDictation?.(message as unknown as PiDictation);
	}

	/** Sends a request and waits for the hub's answer. Throws with a message to show. */
	async request(message: { type: string } & Record<string, unknown>): Promise<PiResult> {
		const id = crypto.randomUUID();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const answer = new Promise<PiResult | null>((resolve) => {
			this.#pending.set(id, resolve);
			timer = setTimeout(() => resolve(null), ANSWER_MS);
		});
		try {
			await this.post(message, id);
			const result = await answer;
			if (!result) throw new Error('Your laptop did not answer. The request may still have arrived.');
			return result;
		} finally {
			clearTimeout(timer);
			this.#pending.delete(id);
		}
	}

	/** Sends a message without waiting for an answer. Throws when the relay can't pass it on. */
	async post(
		message: { type: string } & Record<string, unknown>,
		id: string = crypto.randomUUID()
	): Promise<void> {
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const plain = new TextEncoder().encode(JSON.stringify({ ...message, id, at: Date.now() }));
		const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.#keys.toHub, plain);
		const data = new Uint8Array(iv.length + sealed.byteLength);
		data.set(iv);
		data.set(new Uint8Array(sealed), iv.length);
		const response = await fetch('/api/pi/send', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: toBase64(data) })
		}).catch(() => {
			throw new Error('Could not reach Stuff. Check your connection.');
		});
		await check(response);
	}
}
