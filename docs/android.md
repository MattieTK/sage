# The Android app

One app for every Sage: the hosted one at sage.tk.gg, and anyone's own server, whether it signs people in with accounts or with Cloudflare Access. It lives in [`android/`](../android), with the page's side of it in [`src/app/`](../src/app) and the server's in [`worker/app-sign-in.ts`](../worker/app-sign-in.ts).

## How it's built

The app is a small Kotlin shell around a web view that opens the chosen server's own site. It isn't a second Sage: each server serves the version of the client that matches it, notes stay in the same encrypted copy a browser would keep, and everything Sage can do is there on the first day. The shell adds what a page can't do.

| Part | Where |
| --- | --- |
| First screen, choosing a server, and the notices | `Screens.kt`, `Look.kt` (Compose) |
| The servers on this phone, and checking an address | `Servers.kt` |
| Signing in through the phone's browser | `SignIn.kt` |
| The web view, what stays in it and what opens outside | `Page.kt` |
| Downloads, and opening a file in another app | `Files.kt` |
| The page's colours behind the phone's own bars | `Edges.kt` |
| Removing one server's copy from the phone | `Wipe.kt` |
| The bar at the bottom, Home, and the sign-in screen | `src/app/AppBar.tsx`, `AppGate.tsx`, `app.css` |
| Back, shared text, colours, links | `src/app/native.ts`, `back.ts` |
| Keeping Sage itself on the phone | `src/app/keep.ts`, `scripts/sw.js`, `offline.json` from `vite.config.ts` |

It looks like the homepage: the same paper, ink and pine, Newsreader for titles, Space Grotesk for everything else, and the valley behind the first screens. At night the valley is under a dark sky. Source builds don't include the painting and draw the built-in valley.

## Connecting to a server

The app asks `GET /api/v1/app`, which needs no sign-in:

```json
{ "app": "sage", "protocol": 1, "origin": "https://notes.example.com", "signIn": "access" }
```

A server from before the app has no such answer, and the app says it needs updating. Behind Cloudflare Access, `/api/v1/*` has to have the [Bypass policy](setup.md#1-pick-a-name-hostname-and-sign-in-mode) that API tokens already use. Servers need HTTPS, because browsers only allow the encrypted copy and the service worker on a secure origin. `localhost` is the exception, for development.

## Signing in

Login providers refuse embedded web views, so this happens in the phone's browser ([RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252)):

1. The app makes a secret and opens `/authorize/app?challenge=<its SHA-256>`.
2. The person signs in there and confirms which account the app gets.
3. The browser goes to `gg.tk.sage:/signed-in?code=…`. The code works once, for two minutes.
4. The app sends the code and the secret to `POST /api/v1/app/session`, and gets cookies for its web view.

With accounts, the app gets a session of its own, so signing out in the browser leaves it signed in. With Access, it gets the Access token the browser had, which lasts as long as the Access application's session does. When it runs out, notes still open and can be edited, and Sage asks for a sign-in to sync.

### App store reviewers

Google Play's reviewers need to reach everything in the app, and can't use a social login. Setting the Worker secret `REVIEW_LOGIN` to `username:password` gives them a way in. Nothing counts wrong guesses, so a password shorter than 24 characters is ignored.

```sh
echo "play-review:$(openssl rand -hex 16)"
```

While it's set, the app's sign-in screen ends with **App store reviewer sign-in**, which opens a form in the browser (`/authorize/app?…&provider=review`) and then goes on like any other sign-in. The website's own sign-in page doesn't mention it. All reviewers share one ordinary account, `reviewer@sage.invalid`. Its address is never verified, so it can't match an invitation or another person. If a reviewer deletes the account, the next sign-in makes a new one.

Set it with `cf`, or in the dashboard. It isn't listed in `cloudflare.config.ts`, where a listed secret is required, and deploys keep it. To try it locally, set up [real sign-in](setup.md#run-it-locally) and start the dev server with `SAGE_DEV_REVIEW_LOGIN=username:password`.

Remove the secret to turn it off. That also ends every session it gave. It does nothing on the private build or on a server without accounts.

## The channel between page and app

Android offers `window.sageApp` to the main frame of the chosen server's origin and to nothing else. `src/app/bridge.ts` has the types.

- **Page to app:** `ready`, `theme` (colours for the edges), `sign-in`, `servers`, `leave` (Back with nowhere to go), and files as `file`, then array buffers, then `file-end`.
- **App to page:** `back`, `keyboard`, `capture` (shared text), `open` (a shortcut), and `sign-in` (it ended without one).

Servers update at their own pace, so an old app meets new pages and a new app meets old ones. Add messages rather than changing what one means, and ignore what you don't know. Raise `protocol` only for a change to signing in that an older app can't follow.

## Without a connection

After Sage has opened once, it opens without the server. On a first visit most files load before there's a service worker, so `keep.ts` fetches everything in `/offline.json`. In the app the service worker also answers with the kept copy when Access redirects to its login or the server answers 5xx. A browser shows those instead.

## Building

You need JDK 17 and the Android SDK, with `ANDROID_HOME` set (or `sdk.dir` in `android/local.properties`).

```sh
cd android
./gradlew :app:assembleDebug            # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest :app:lintDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

To use a server on your computer, run `adb reverse tcp:5173 tcp:5173` and connect to `localhost:5173`. The service worker only exists in a production build, so test offline with `npx vite build --mode development` and `npx vite preview --mode development --host 0.0.0.0`.

A release is signed with a key from outside the repository. Google Play takes the bundle, and the APK installs directly:

```sh
export SAGE_ANDROID_KEYSTORE=/path/to/key.jks SAGE_ANDROID_KEYSTORE_PASSWORD=…
./gradlew :app:bundleRelease            # app/build/outputs/bundle/release/app-release.aab
./gradlew :app:assembleRelease          # app/build/outputs/apk/release/app-release.apk
```

`SAGE_ANDROID_KEY_ALIAS` is `sage` by default, and `SAGE_ANDROID_KEY_PASSWORD` is the keystore's. Raise `versionCode` for every upload to Play, including to a test track.

With Play App Signing, this is only the upload key: Google signs what people install with a key it holds, and can replace a lost upload key. Android only installs an update signed like the version before it, so an APK you signed yourself can't be updated from Play, or the other way round. To offer a download outside Play that can, take the signed universal APK from the App bundle explorer in Play Console.

## Not there yet

- Sharing into Sage takes text and links, not images or files.
- There are no widgets or notifications.
- Connecting Linear or Notion in Settings finishes in the browser.
- Choosing a whole folder to import hasn't been tested.
