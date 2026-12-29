// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { PiFile } from '#lib/pi-files.ts';
import type { Account } from '#lib/server/auth.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** The signed-in account, with its data key, or null when signed out. */
			account: Account | null;
		}
		// interface PageData {}
		interface PageState {
			/** The Pi session that is open on `/pi`, so going back returns to the list. */
			piSession?: string;
			/**
			 * The file browser that is open over it, if any: the session's folder, the folder
			 * shown, and how many steps back close it.
			 */
			piBrowse?: { root: string; path: string; depth: number };
			/** The laptop file that is open over them, if any. */
			piFile?: PiFile;
		}
		// interface Platform {}
	}
}

export {};
