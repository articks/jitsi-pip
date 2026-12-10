# Test results

[Русский](TEST_RESULTS.ru.md) | English

## Version 1.3.5

- `npm run check` passed with 69 tests, four distribution bundles, and the Jitsi `2.0.11146` compatibility contract. The same contract passed against `stable/jitsi-meet_11509`.
- Cross-origin IFrame SDK tests verified parent-origin avatar handling with no callback, an explicit URL approval, and a callback that throws.

## Version 1.3.4

- `npm run check` passed in local Docker without network access: 66 tests, four distribution bundles, and the Jitsi `2.0.11146` compatibility contract. The same contract passed against `stable/jitsi-meet_11509`.
- Tests verified wildcard handshakes from HTTPS, an HTTP `.localhost` subdomain, and non-loopback HTTP. Opaque origins, messages from the wrong window or connection, and data sent to a wildcard target are still rejected.
- With Document PiP unavailable on the SDK page, the adapter hid and restored the iframe button without a media connection or status messages. The existing Auto PiP tests passed unchanged.

## Version 1.3.3

- `npm run check` passed in local Docker without network access: 62 tests, four distribution bundles, and the Jitsi `2.0.11146` compatibility contract. The same contract passed against `stable/jitsi-meet_11509`.
- Tests verified explicit wildcard opt-in, JS config priority over the script attribute, exact-origin status delivery, and rejection of an untrusted source window, an opaque origin, or non-loopback HTTP.
- The local HTTPS fixture served both new bundles byte-for-byte. The compiled plugin read the attribute at script execution and preserved `autoOpen` and explicit origin settings.

## Version 1.3.2

- `npm run check` passed in a local Docker container without network access: 58 tests, both entry points and their minified builds, and the Jitsi `2.0.11146` compatibility contract. The same contract also passed against `stable/jitsi-meet_11509`.
- Tests exercised two SDK iframes from the same origin. Only the opted-out frame removed `browser-pip`, including after a config update. Early handshakes, untrusted messages, and disconnects were checked. Existing Auto PiP tests passed, and the iframe status retained its original `autoOpen` setting.
- The local HTTPS fixture served both new bundles byte-for-byte. The default SDK URL forwards no override, and `?hide-toolbar=1` forwards only `showToolbarButton: false`. Native tab-switch opening remains a browser smoke test.

## Version 1.3.1

- `npm run check` passed: 54 tests, the Jitsi `2.0.11146` compatibility contract, and checks for all four bundles. The same contract also passed against `stable/jitsi-meet_11509`.
- Tests verify that `showToolbarButton: false` preserves other buttons and prevents `browser-pip` from returning after a configuration reload. Auto PiP and the public `open()` method work with the toolbar button both shown and hidden.

## Version 1.3.0

- The full `npm run check` passed in local Docker. It ran TypeScript, 50 tests, the Jitsi `2.0.11146` contract at `48d96e4`, and the build and standalone checks for all four files.
- The browser smoke ran against loopback ports `4173` and `4174`, which are different origins. The trusted adapter connected and all five WebRTC video slots received frames. Stopping the simulated share moved the speaker to the upper tile without a duplicate. The mute button in the PiP view updated the mock Jitsi conference across origins.
- The preview harness simulated the browser's `contentoccluded` callback and return to the tab. It verified automatic open and close, suppression after dismissal, and reopening by hand. Untrusted parents and removal of the adapter left the iframe in Video PiP mode.
- A manual native window request succeeded in the in-app browser, which closes the secondary window immediately. Native tab-change dispatch over HTTPS with real capture and site permission remains a separate verification. The HTTP preview uses real messaging and WebRTC, but substitutes the window and browser callbacks.
- The [local Docker SDK fixture](../test/jitsi/README.md#iframe-sdk-on-two-https-origins) served Jitsi `stable-11509-1` on port `18443` and the SDK page on `18444`, both over HTTPS. Both served bundles matched `dist/`; the local BOSH endpoint opened an XMPP session and Jicofo registered the video bridge.

## Version 1.2.14 (September 15, 2026)

## Automated checks

- `npm run typecheck` — passed.
- Vitest — 4 test files and 38 tests passed.
- The adjacent `../jitsi-meet` checkout is not present in this workspace; the contract test instead used the exact upstream `stable/jitsi-meet_11146` archive and passed.
- esbuild production build — passed and produced both distribution variants.
- Standalone checks — passed for both files; neither contains runtime `import`, `export`, or `require` statements.
- `dist/jitsi-meet-pip.js` — 65,580 bytes; SHA-256 `38fef316ca4b7c1f3937251bcd4c28fd87fdb89e5b7109a625bacb393c5430ea`.
- `dist/jitsi-meet-pip.min.js` — 43,050 bytes; SHA-256 `0c661e1e5fcfd01346505ac858357599fe5de2f1e9d69b2aad15a07c132f6223`.
- Both bundles expose the same standalone API and contain the complete MIT copyright and permission notice.
- `npm audit --omit=dev` — 0 runtime vulnerabilities. The full development audit reports two moderate findings in Vitest's test-only mocker dependency; remediation currently requires the next major Vitest release and does not affect either standalone bundle.

## Docker

The complete `npm run check` command has passed in a local `node:24-bookworm` container through the Docker Compose project `jitsi-meet-pip-test`.

The separate `jitsi-meet-pip-local` integration stack uses official `stable-11146-1` images. Its `web`, `prosody`, `jicofo`, and `jvb` services bind only to localhost and use configuration under `test/jitsi/`.

## Browser smoke test

The local `test/browser/index.html` page was served from an isolated Docker container and opened through `127.0.0.1`.

Verified behavior:

- the bundle loads and publishes `JitsiBrowserPiP`;
- Document PiP support is detected;
- four remote tracks can be selected and reordered;
- the toolbar event produces a real `document-pip-enter` event;
- the browser console contains no plugin errors or warnings during the normal scenario.

The `1.2.x` mock includes an active screen share, a local participant, a dominant-speaker rotation, and a screen-share toggle. Version `1.2.14` DOM and unit tests verify that the upper tile switches between the remote active speaker and screen sharing, the featured speaker is excluded before the lower-grid limit, and a speaking share owner returns to the lower grid. The embedded browser closes the secondary always-on-top window immediately after entry, so prolonged interaction with a real Document PiP window remains a manual smoke-test scenario.

## Complete local Jitsi smoke test

Official Jitsi Meet `stable-11146-1` was opened at `https://127.0.0.1:18443/` with a dedicated local CA and a certificate covering `localhost` and `127.0.0.1`. The stack uses relative BOSH with XMPP WebSocket disabled.

Verified behavior:

- `plugin.head.html` loads the current minified bundle after `app.bundle.min.js`;
- the page uses cache key `v=1.2.14`, and the bundle served by Jitsi matches the local production build byte-for-byte;
- the Picture-in-Picture toolbar item remains registered after Jitsi asynchronously reloads `config.js`;
- multiple local browser clients can join the same room, and JVB completes ICE and DTLS;
- Auto PiP distinguishes `contentoccluded` from `useraction`, synchronizes Media Session capture state, and reports missing browser events after returning;
- Auto PiP registers again when a live local capture track appears and exposes protocol, secure-context, capture, and handler readiness;
- HTTP loopback origins receive accurate HTTPS diagnostics instead of a false permission prompt;
- manually closing automatic PiP suppresses further automatic openings for the current conference instance without disabling manual PiP;
- the large tile selects and detaches remote and local desktop tracks without leaks;
- without sharing, the upper tile shows the active remote speaker or their avatar and excludes that participant from the lower grid before applying the limit;
- during sharing, normal lower-grid selection resumes, so a speaking share owner can appear below while an inactive owner is not inserted specially;
- the local participant remains the first lower card, and one or three real cards are completed to two or four positions with an accessible placeholder;
- the upper featured-media slot and lower participant section remain equal in height at the initial `240×480` size;
- microphone and camera icons follow enabled and muted states;
- the red hangup control uses the plugin's own filled SVG and has no dependency on Jitsi toolbar DOM;
- conference and lobby counts update through Redux without reopening PiP;
- all UI labels can be configured through `config.browserPip`, while the default title remains `PiP`;
- the complete MIT text is embedded in both standalone bundles.

The September 15 browser smoke test confirmed the plugin button in Jitsi's native “More actions” menu and invoked manual PiP. No console entries originated from `JitsiBrowserPiP`; unrelated local Jitsi warnings about missing TURN credentials, Wake Lock, and the bundled XML utility remain visible.

The local HTTPS endpoint responds over HTTP/2, and its certificate chain was verified with the generated CA. The local CA was added to the current macOS login keychain only after explicit user approval; removal instructions are in [test/jitsi/README.md](../test/jitsi/README.md).

The stack was intentionally left available for manual testing. Start, log, and stop commands are documented in [test/jitsi/README.md](../test/jitsi/README.md).
