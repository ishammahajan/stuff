import { error, json } from '@sveltejs/kit';
import {
	attachmentType,
	isWav,
	MAX_AUDIO_BYTES,
	MAX_FILE_BYTES
} from '#lib/server/captures.ts';
import { interpretSplit } from '#lib/server/openrouter.ts';
import { cleanAmount, loadSettings } from '#lib/server/settings.ts';
import { keepSpeech } from '#lib/server/speech.ts';
import { MAX_PERSON_LENGTH, MAX_SHARES, type ShareDraft } from '#lib/shares.ts';
import type { RequestHandler } from './$types';

/** The split on screen, with malformed entries left out. */
function readDrafts(text: FormDataEntryValue | null): ShareDraft[] {
	let raw: unknown;
	try {
		raw = JSON.parse(String(text));
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((item) => typeof item?.person === 'string' && typeof item?.amount === 'string')
		.slice(0, MAX_SHARES)
		.map((item) => ({
			person: item.person.slice(0, MAX_PERSON_LENGTH),
			amount: item.amount.slice(0, 20),
			percent: item.percent === true,
			settled: item.settled === true
		}));
}

/**
 * Works out a split from a description. The multipart form holds `audio` (a WAV file),
 * `file` (a photo or PDF of the bill), or both, with `current`, the split on screen as
 * JSON, and `bill`, the whole amount, left out for a rule's split. Responds with
 * `{ heard, drafts }` for the user to check. Nothing is stored.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const form = await request.formData();
	const audioField = form.get('audio');
	const fileField = form.get('file');
	const audioFile = audioField instanceof File ? audioField : null;
	const attached = fileField instanceof File ? fileField : null;
	if (!audioFile && !attached) error(400, 'Send a recording, a file, or both.');
	if (audioFile && audioFile.size > MAX_AUDIO_BYTES) error(413, 'The recording is too long.');
	if (attached && attached.size > MAX_FILE_BYTES) error(413, 'The file is larger than 10 MB.');
	const bill = form.has('bill') ? cleanAmount(String(form.get('bill'))) : null;
	if (form.has('bill') && !bill) error(400, 'The bill must be an amount above 0.');

	let audio: Buffer | null = audioFile && Buffer.from(await audioFile.arrayBuffer());
	if (audio && !isWav(audio)) error(400, 'The recording must be a WAV file.');
	if (audio) {
		const whole = audio;
		audio = await keepSpeech(whole).catch((err) => {
			console.error('Speech detection failed for a split:', err);
			return whole;
		});
	}
	let file = null;
	if (attached) {
		const data = Buffer.from(await attached.arrayBuffer());
		const type = attachmentType(data);
		if (!type) error(400, 'Only images and PDFs can be sent.');
		file = { data, info: { name: attached.name, type } };
	}
	if (!audio && !file) error(422, 'No speech was heard. Try again.');

	const { names } = await loadSettings(locals.account!);
	try {
		return json(await interpretSplit({ audio, file }, bill, readDrafts(form.get('current')), names));
	} catch (err) {
		console.error('Working out a split failed:', err);
		error(502, 'The split could not be worked out. Try again, or fill it in.');
	}
};
