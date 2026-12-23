// Live audio from the microphone as raw 16-bit mono samples at 16 kHz, for dictation.
// A memo is recorded as a file instead; see `Pill.svelte`.

export interface Microphone {
	/** Releases the microphone, after passing on the last samples. */
	stop(): Promise<void>;
}

// Runs on the audio thread. The microphone's own rate is kept until here, because not
// every browser converts it. Averaging the samples in each step also softens the
// high tones that 16 kHz can't hold.
const WORKLET = `
registerProcessor('pcm', class extends AudioWorkletProcessor {
	constructor() {
		super();
		this.chunk = new Int16Array(4000);
		this.length = 0;
		this.sum = 0;
		this.count = 0;
		this.phase = 0;
		this.port.onmessage = () => {
			this.flush();
			this.port.postMessage(null);
		};
	}
	flush() {
		this.port.postMessage(this.chunk.slice(0, this.length));
		this.length = 0;
	}
	process([[samples]]) {
		for (const sample of samples ?? []) {
			this.sum += sample;
			this.count += 1;
			this.phase += 16000;
			if (this.phase < sampleRate) continue;
			const level = Math.max(-1, Math.min(1, this.sum / this.count));
			for (; this.phase >= sampleRate; this.phase -= sampleRate) {
				this.chunk[this.length++] = level * 32767;
				if (this.length === this.chunk.length) this.flush();
			}
			this.sum = 0;
			this.count = 0;
		}
		return true;
	}
});`;

/**
 * Starts listening. `onAudio` gets a quarter of a second at a time. `onLost` is called
 * when the phone takes the microphone away. Call this from a tap, so that Safari lets
 * the audio run. Throws with a message to show.
 */
export async function openMicrophone(
	onAudio: (pcm: Uint8Array) => void,
	onLost: () => void
): Promise<Microphone> {
	const context = new AudioContext();
	context.resume().catch(() => {});
	let stream: MediaStream | undefined;
	const release = () => {
		stream?.getTracks().forEach((track) => track.stop());
		context.close().catch(() => {});
	};
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
			throw new Error('Microphone access was blocked. Allow it for this site and try again.');
		});
		const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
		await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
		const node = new AudioWorkletNode(context, 'pcm');
		let flushed = () => {};
		node.port.onmessage = ({ data }: MessageEvent<Int16Array<ArrayBuffer> | null>) => {
			if (data === null) flushed();
			else if (data.length) onAudio(new Uint8Array(data.buffer));
		};
		context.createMediaStreamSource(stream).connect(node);
		// Audio only flows toward the speaker. The node's own output is silent.
		node.connect(context.destination);
		stream.getAudioTracks()[0].onended = onLost;
		return {
			async stop() {
				await new Promise<void>((resolve) => {
					flushed = resolve;
					// The audio thread doesn't answer when the phone has paused it.
					setTimeout(resolve, 300);
					node.port.postMessage('flush');
				});
				release();
			}
		};
	} catch (error) {
		release();
		throw error;
	}
}
