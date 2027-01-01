// The channel between Sage and its Android app (android/). The app shows this site in a web view and adds what a web
// page can't do: signing in through the phone's browser, saving and opening files, the Back gesture, and text shared
// from other apps. Android offers the channel to the main page of the server the person chose and to nothing else.
// In a browser there is none, and everything here does nothing.
interface Channel {
  postMessage(message: string | ArrayBuffer): void;
  onmessage: ((e: MessageEvent<string>) => void) | null;
}

/** what the app says to the page */
export type FromApp =
  | { type: 'back' }
  | { type: 'keyboard'; open: boolean }
  | { type: 'capture'; title?: string; text?: string }
  | { type: 'open'; path: string }
  /** signing in ended without a sign-in: `message` is why, unless the person just closed it */
  | { type: 'sign-in'; message?: string };

const channel = typeof window === 'undefined' ? null : ((window as unknown as { sageApp?: Channel }).sageApp ?? null);

/** whether this page is open in the Android app */
export const inApp = !!channel;

export const tell = (message: { type: string; [k: string]: unknown }) => channel?.postMessage(JSON.stringify(message));

export function listen(hear: (m: FromApp) => void) {
  if (channel) channel.onmessage = (e) => hear(JSON.parse(e.data) as FromApp);
}

let signingIn: { resolve: () => void; reject: (e: Error) => void } | null = null;

/** Sign in through the phone's browser. Once that's done the app opens this page afresh, so this only settles when it isn't. */
export function signInThroughApp(method?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    signingIn = { resolve, reject };
    tell({ type: 'sign-in', method });
  });
}

export function signInEnded(message?: string) {
  const waiting = signingIn;
  signingIn = null;
  if (message) waiting?.reject(new Error(message));
  else waiting?.resolve();
}

/** the app's own screen for choosing a server */
export const chooseServer = () => tell({ type: 'servers' });

const CHUNK = 512 * 1024;
let files = 0;
/** one file at a time: its bytes follow its name on the channel */
let sending = Promise.resolve();

/** keep a file in the phone's Downloads, or open it in an app that can show it */
export function handToApp(file: Blob, name: string, what: 'save' | 'open'): Promise<void> {
  const send = async () => {
    const id = ++files;
    tell({ type: 'file', id, name, mime: file.type.split(';')[0] || 'application/octet-stream', size: file.size, open: what === 'open' });
    for (let at = 0; at < file.size; at += CHUNK) channel!.postMessage(await file.slice(at, at + CHUNK).arrayBuffer());
    tell({ type: 'file-end', id });
  };
  return (sending = sending.then(send, send));
}
