// Dictation on the Pi screen: sends the microphone to the hub on the laptop, which
// transcribes it, and puts the text in a comment or the reply. One runs at a time.
import { openMicrophone, type Microphone } from '#lib/microphone.ts';
import { toBase64, type PiDictation, type PiLink } from '#lib/pi-link.ts';

/** How long the hub gets to send the final text. */
const FINISH_MS = 20_000;
/** Up to 10 s of audio per message, which stays within what the relay takes. */
const MAX_CHUNKS = 40;

export interface DictationTarget {
	/** Names the field, so the page can show where the text goes. */
	key: string;
	/** Words the transcription should know. */
	keyterms: string[];
	/** The text already in the field. The dictated text is added to it. */
	before: string;
	write(text: string): void;
}

interface Run {
	id: string;
	link: PiLink;
	target: DictationTarget;
	microphone?: Microphone;
	/** What the link calls with this dictation's progress. */
	receive?: (message: PiDictation) => void;
	/** Audio that is not sent yet. */
	queue: Uint8Array[];
	/** Settles once the hub has accepted the dictation. */
	accepted: Promise<void>;
	/** Settles once the audio queued so far is sent. */
	sending?: Promise<void>;
	timer?: ReturnType<typeof setTimeout>;
}

export class Dictation {
	phase = $state<'idle' | 'starting' | 'listening' | 'finishing'>('idle');
	/** The key of the field being dictated. */
	target = $state<string | null>(null);
	notice = $state('');
	#run: Run | undefined;

	/** Starts dictating. Call it from a tap; see `openMicrophone`. */
	async start(link: PiLink, target: DictationTarget): Promise<void> {
		if (this.#run) return;
		const id = crypto.randomUUID();
		const run: Run = { id, link, target, queue: [], accepted: Promise.resolve() };
		this.#run = run;
		this.phase = 'starting';
		this.target = target.key;
		this.notice = '';
		try {
			// Audio heard before the hub accepts waits in the queue.
			const microphone = await openMicrophone(
				(pcm) => {
					run.queue.push(pcm);
					if (this.phase !== 'starting') this.#send(run);
				},
				() => void this.stop()
			);
			run.microphone = microphone;
			if (this.#run !== run) return void microphone.stop();
			run.receive = (message) => this.#receive(run, message);
			link.onDictation = run.receive;
			run.accepted = link
				.request({ type: 'dictate', action: 'start', dictation: id, keyterms: target.keyterms })
				.then((result) => {
					if (result.status !== 200) throw new Error(result.message ?? 'Dictation did not start.');
				});
			await run.accepted;
			if (this.#run !== run) return;
			if (this.phase === 'starting') this.phase = 'listening';
			this.#send(run);
		} catch (error) {
			this.#fail(run, error);
		}
	}

	/** Stops listening, and waits for the rest of the text. */
	async stop(): Promise<void> {
		const run = this.#run;
		if (!run || this.phase === 'finishing') return;
		// There is nothing to transcribe before the microphone is on.
		if (!run.microphone) return this.cancel();
		this.phase = 'finishing';
		try {
			await run.microphone.stop();
			await run.accepted;
			this.#send(run);
			await run.sending;
			if (this.#run !== run) return;
			run.timer = setTimeout(
				() => this.#fail(run, new Error('Your laptop did not send the final text.')),
				FINISH_MS
			);
			// A 404 means the hub ended it by itself. Its last message says why.
			await run.link.request({ type: 'dictate', action: 'stop', dictation: run.id });
		} catch (error) {
			this.#fail(run, error);
		}
	}

	/** Stops listening, and puts back the text the field had. */
	cancel(): void {
		const run = this.#run;
		if (!run) return;
		this.#end(run);
		run.target.write(run.target.before);
		run.link.post({ type: 'dictate', action: 'cancel', dictation: run.id }).catch(() => {});
	}

	/** Sends the queued audio in order, one message at a time. */
	#send(run: Run): void {
		run.sending ??= (async () => {
			while (this.#run === run && run.queue.length) {
				const chunks = run.queue.splice(0, MAX_CHUNKS);
				const audio = toBase64(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()));
				await run.link.post({ type: 'dictate', action: 'audio', dictation: run.id, audio });
			}
		})()
			.catch((error) => this.#fail(run, error))
			.finally(() => (run.sending = undefined));
	}

	#receive(run: Run, message: PiDictation): void {
		if (this.#run !== run || message.dictation !== run.id) return;
		if (message.text) {
			run.target.write([run.target.before.trim(), message.text].filter(Boolean).join(' '));
		}
		if (message.notice) this.notice = message.notice;
		if (!message.done) return;
		this.#end(run);
		if (message.error) this.notice = message.error;
	}

	/** Ends with a message. The text heard so far stays. */
	#fail(run: Run, error: unknown): void {
		if (this.#run !== run) return;
		this.#end(run);
		this.notice = error instanceof Error ? error.message : 'Dictation failed.';
		run.link.post({ type: 'dictate', action: 'cancel', dictation: run.id }).catch(() => {});
	}

	#end(run: Run): void {
		clearTimeout(run.timer);
		this.#run = undefined;
		this.phase = 'idle';
		this.target = null;
		// A dictation of the next turn may have started while this one finished.
		if (run.link.onDictation === run.receive) run.link.onDictation = undefined;
		void run.microphone?.stop();
	}
}
