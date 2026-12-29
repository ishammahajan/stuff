// The phone's half of the link to the Pi hub. The hub's half, `hub/remote.ts` in the Pi
// Workbench repository, describes the protocol. The two must change together.
//
// The pairing code holds a secret that only the phone and the hub ever have. The keys
// made from it are kept in IndexedDB in a form that scripts can use but not read out.

/**
 * Raised with every change that the other half must know about. The hub sends its own
 * number on connecting, so an outdated half is named instead of quietly failing.
 */
export const PROTOCOL_VERSION = 4;

export interface PiSession {
	id: string;
	name: string;
	folder: string;
	status: 'starting' | 'idle' | 'working' | 'waiting';
	/** Both are set while the session waits for a reply. */
	waitingSince?: number;
	turnId?: string;
}

/** A tool's fields by name. A value is null while the field is not chosen to be shown. */
export type PiFields = Record<string, string | null>;

export type PiBlock = (
	| { kind: 'text' | 'thinking'; text: string }
	| {
			kind: 'tool';
			name: string;
			isError: boolean;
			running?: boolean;
			input: PiFields;
			output: PiFields;
	  }
) & {
	/** Files the block names that can be opened: absolute paths by the name in the text. */
	files?: Record<string, string>;
};

/** Details of a session. Everything but the folder may be unknown. */
export interface PiInfo {
	cwd: string;
	name?: string;
	firstMessage?: string;
	model?: string;
	started?: string;
	context?: {
		/** Null when Pi does not know yet, such as right after compaction. */
		tokens: number | null;
		window: number;
		/** A smaller limit than the window, when there is one. */
		budget?: number;
		parts: { name: string; tokens: number }[];
	};
}

/** A skill or prompt a reply can start with, without its slash. */
export interface PiCommand {
	name: string;
	description?: string;
}

/** What the open session shows now. Every update makes a new one, and keeps unchanged blocks. */
export interface PiView {
	/** `compose` waits for the first message; `gone` means the session is not running. */
	state: 'idle' | 'working' | 'turn' | 'compose' | 'gone';
	/** What a reply must name. Without it, the session takes no reply now. */
	open?: string;
	blocks: PiBlock[];
	info?: PiInfo;
	commands: PiCommand[];
}

/** A project folder on the laptop, with its newest sessions. */
export interface PiProject {
	path: string;
	name: string;
	sessions: {
		id: string;
		name?: string;
		firstMessage: string;
		modified: number;
		status: 'stopped' | 'stopping' | 'idle' | 'working' | 'waiting';
	}[];
}

/** The hub's answer to a request. `status` follows HTTP. */
export interface PiResult {
	status: number;
	message?: string;
	version?: number;
	sessions?: PiSession[];
	projects?: PiProject[];
	/** The session an action started or found. */
	session?: string;
	/** Number of the last update of a watch. */
	n?: number;
}

/** Part of a file on the laptop, from the requested position. */
export interface PiFilePart {
	kind: 'text' | 'image' | 'binary';
	/** Media type of an image. */
	mime?: string;
	/** Size of the whole file in bytes. */
	size: number;
	/** Changes when the file is written. */
	modified: number;
	/** Empty for a binary file, and at the end of the file. */
	bytes: Uint8Array<ArrayBuffer>;
}

/** A file or folder inside a folder on the laptop. */
export interface PiEntry {
	name: string;
	folder: boolean;
}

/** A file that differs from the last commit. */
export interface PiChangedFile {
	/** Relative to the folder that was asked for. */
	path: string;
	change: 'new' | 'changed' | 'deleted';
}

/** A change to a watched session, with only what is new. */
interface PiUpdate {
	watch: string;
	/** Counts up from 1, so a lost update shows as a gap. */
	n: number;
	state: PiView['state'];
	open?: string;
	length?: number;
	blocks?: { index: number; block: PiBlock }[];
	info?: PiInfo;
	commands?: PiCommand[];
}

interface Watch {
	/** New each time the watch starts over. */
	id: string;
	session: string;
	n: number;
	view: PiView;
	onView: (view: PiView) => void;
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
/** The hub ends a watch that is not renewed for 90 s. */
const RENEW_MS = 30_000;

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

export interface PiHandlers {
	onOnline(online: boolean): void;
	onSessions(sessions: PiSession[]): void;
	/** The hub's protocol version; see `PROTOCOL_VERSION`. */
	onVersion(version: number): void;
}

/** A live connection to the hub, through the relay. */
export class PiLink {
	/** Called with the progress of a dictation, while there is one. */
	onDictation: ((message: PiDictation) => void) | undefined;
	#keys: Keys;
	#handlers: PiHandlers;
	#events: EventSource | undefined;
	#pending = new Map<string, (result: PiResult) => void>();
	/** When the newest session list was made, so an older one never replaces it. */
	#listedAt = 0;
	/** Settles once every message so far is handled. Updates only make sense in order. */
	#receiving: Promise<void> = Promise.resolve();
	#watch: Watch | undefined;

	constructor(keys: Keys, handlers: PiHandlers) {
		this.#keys = keys;
		this.#handlers = handlers;
	}

	/** Connects, or reconnects: a phone can drop the stream while the page is in the background. */
	connect(): void {
		this.close();
		const events = new EventSource('/api/pi/events');
		this.#events = events;
		events.addEventListener('hub', (event) => {
			const online = event.data === 'online';
			this.#handlers.onOnline(online);
			if (!online) return;
			this.request({ type: 'sync' })
				.then(({ status, version }) => {
					// The first version did not send its number.
					if (status === 200) this.#handlers.onVersion(version ?? 1);
				})
				.catch(() => {});
			// Updates may have been lost while there was no connection.
			if (this.#watch) this.#restart(this.#watch);
		});
		events.onmessage = (event) => {
			this.#receiving = this.#receiving.then(() => this.#receive(event.data)).catch(() => {});
		};
		events.onerror = () => this.#handlers.onOnline(false);
	}

	/**
	 * Follows a session, one at a time, and calls `onView` with everything it shows after
	 * each change. Returns a function that stops.
	 */
	watch(session: string, onView: (view: PiView) => void): () => void {
		const view: PiView = { state: 'idle', blocks: [], commands: [] };
		const watch: Watch = { id: '', session, n: 0, view, onView };
		this.#watch = watch;
		this.#restart(watch);
		const timer = setInterval(() => void this.#renew(watch), RENEW_MS);
		return () => {
			clearInterval(timer);
			if (this.#watch === watch) this.#watch = undefined;
			this.post({ type: 'unwatch', watch: watch.id }).catch(() => {});
		};
	}

	/** Follows the watched session again, after it was gone. */
	rewatch(): void {
		if (this.#watch) this.#restart(this.#watch);
	}

	/** Asks for the whole session again. What is on screen stays until it arrives. */
	#restart(watch: Watch): void {
		if (watch.id) this.post({ type: 'unwatch', watch: watch.id }).catch(() => {});
		const id = crypto.randomUUID();
		watch.id = id;
		watch.n = 0;
		this.request({ type: 'watch', watch: id, session: watch.session })
			.then(({ status }) => {
				if (status === 404 && watch.id === id) this.#show(watch, { ...watch.view, state: 'gone', open: undefined });
			})
			// The next renewal tries again.
			.catch(() => {});
	}

	/** Keeps the hub sending, and starts over when it stopped or an update was lost. */
	async #renew(watch: Watch): Promise<void> {
		if (watch.view.state === 'gone') return;
		const { id } = watch;
		const result = await this.request({ type: 'renew', watch: id }).catch(() => null);
		if (!result || this.#watch !== watch || watch.id !== id) return;
		if (result.status !== 200 || (result.n ?? 0) > watch.n) this.#restart(watch);
	}

	#show(watch: Watch, view: PiView): void {
		watch.view = view;
		if (this.#watch === watch) watch.onView(view);
	}

	#update(update: PiUpdate): void {
		const watch = this.#watch;
		if (!watch || update.watch !== watch.id) return;
		if (update.n !== watch.n + 1) return this.#restart(watch);
		const first = watch.n === 0;
		watch.n = update.n;
		const { state, open } = update;
		if (state === 'gone') return this.#show(watch, { ...watch.view, state, open: undefined });
		const blocks = first ? [] : watch.view.blocks.slice(0, update.length);
		for (const { index, block } of update.blocks ?? []) blocks[index] = block;
		this.#show(watch, {
			state,
			open,
			blocks,
			info: update.info ?? watch.view.info,
			commands: update.commands ?? watch.view.commands
		});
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
			this.#handlers.onSessions(message.sessions as PiSession[]);
		}
		if (message.type === 'result') {
			this.#pending.get(String(message.request))?.(message as unknown as PiResult);
		}
		if (message.type === 'state') this.#update(message as unknown as PiUpdate);
		if (message.type === 'dictation') this.onDictation?.(message as unknown as PiDictation);
	}

	/** Reads a part of a file from byte `offset`. Throws with a message to show. */
	async readFile(path: string, offset: number): Promise<PiFilePart> {
		const result = await this.request({ type: 'file', path, offset });
		if (result.status !== 200) throw new Error(result.message ?? 'The laptop could not read this file.');
		const { data, ...part } = result as unknown as Omit<PiFilePart, 'bytes'> & { data: string };
		return { ...part, bytes: fromBase64(data) };
	}

	/** Lists a folder, folders first. `more` means the list was cut. */
	listFolder = (path: string) =>
		this.#browse<{ entries: PiEntry[]; more: boolean }>({ type: 'folder', path });

	/** Finds files below a folder whose relative path holds every word. */
	searchFiles = (path: string, query: string) =>
		this.#browse<{ files: string[]; more: boolean }>({ type: 'search', path, query });

	/** Lists what Git shows as changed below a folder. Outside a repository, `files` is absent. */
	changedFiles = (path: string) =>
		this.#browse<{ files?: PiChangedFile[]; more?: boolean }>({ type: 'changes', path });

	async #browse<T>(message: { type: string } & Record<string, unknown>): Promise<T> {
		const result = await this.request(message);
		if (result.status !== 200) throw new Error(result.message ?? 'The laptop could not read this folder.');
		return result as unknown as T;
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
