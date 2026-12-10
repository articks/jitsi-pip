# Jitsi Meet Browser PiP

[Русский](README.ru.md) | English

A standalone Jitsi Meet plugin that opens a separate Picture-in-Picture window with multiple active participants and conference controls.

This is open source software distributed under the [MIT License](LICENSE). Any use, modification, and distribution, including commercial use, is permitted as long as the copyright notice and license text are retained. Author: [Dmitry Karasev](https://github.com/articks) <articks@gmail.com>.

The plugin is developed and tested against Jitsi Meet `2.0.11146` (`stable/jitsi-meet_11146`, commit `48d96e4`). It uses the internal `window.APP`, `APP.store`, and `APP.conference` objects, so the contract test must be repeated after upgrading Jitsi.

## Installation

For production, copy `dist/jitsi-meet-pip.min.js` to a directory served by Jitsi, such as `/usr/share/jitsi-meet/libs/`, and add this to `plugin.head.html`:

```html
<script src="/libs/jitsi-meet-pip.min.js?v=1.3.5"></script>
```

The stock Jitsi Meet 2.0.11146 `plugin.head.html` is included after `app.bundle.min.js`. The plugin first adds its button to the global `config.customToolbarButtons` array and synchronizes it with the Redux configuration after `APP.store` becomes available. This keeps the button registered even when Jitsi asynchronously reloads `config.js`.

A regular `npm run build` produces minified and readable standalone files with no runtime dependencies.

- `dist/jitsi-meet-pip.min.js` — minified production bundle;
- `dist/jitsi-meet-pip.js` — readable unminified bundle for auditing and debugging.

`npm run build:debug` creates source maps for the readable bundles. For pages using the IFrame SDK, the production build also provides `dist/jitsi-meet-pip-embed.min.js` and its readable version `dist/jitsi-meet-pip-embed.js`.

Changing `config.js` is optional. To customize the plugin, define these settings before loading it:

```js
config.browserPip = {
    allowedParentOrigins: [],
    enabled: true,
    autoOpen: true,
    showToolbarButton: true,
    showScreenShare: true,
    includeLocalScreenShare: true,
    maxParticipants: 4,
    closeAutoOnReturn: true,
    buttonText: 'Picture in Picture',
    windowTitle: 'PiP',
    microphoneLabel: 'Microphone',
    cameraLabel: 'Camera',
    enableMicrophoneLabel: 'Turn on microphone',
    disableMicrophoneLabel: 'Turn off microphone',
    enableCameraLabel: 'Turn on camera',
    disableCameraLabel: 'Turn off camera',
    returnToConferenceLabel: 'Return to conference',
    hangupLabel: 'Hang up',
    noScreenShareLabel: 'No active screen share',
    waitingParticipantLabel: 'Waiting for a participant',
    noActiveSpeakerLabel: 'No active speaker',
    participantLabel: 'Participant',
    screenShareLabel: 'Screen share',
    youLabel: 'You',
    participantsLabel: 'Participants',
    lobbyLabel: 'In lobby'
};
```

Set `showToolbarButton: false` in `config.browserPip` before loading the plugin on the Jitsi page to hide its button from the toolbar and the More actions menu. Jitsi appends `customToolbarButtons` to `toolbarButtons`, so omitting `browser-pip` from `toolbarButtons` does not hide it. The setting does not affect other buttons, Auto PiP, or manual opening through `JitsiBrowserPiP.open()` or the IFrame SDK adapter.

## IFrame SDK

The plugin chooses the mode automatically. A Jitsi tab uses the standalone bundle as before. A meeting embedded directly in a top-level page uses that page's Document PiP window once the adapter and the trusted iframe connect. Without that connection, the Jitsi button uses standard Video PiP when the browser and its permissions policy support it.

1. In Jitsi's `plugin.head.html`, replace the basic script tag above with the configured version below. Enter the embedding page's exact origin, including its scheme, hostname, and port if specified. Each approved origin is a separate array entry. Use only pages you trust with in-call video and controls.

   ```html
   <script>
       window.config = window.config || {};
       window.config.browserPip = {
           ...window.config.browserPip,
           allowedParentOrigins: ['https://portal.example.com']
       };
   </script>
   <script src="/libs/jitsi-meet-pip.min.js?v=1.3.5"></script>
   ```

2. On the SDK page, load `dist/jitsi-meet-pip-embed.min.js` from your site's assets or the trusted Jitsi deployment. Use the same plugin version on both pages. After creating `JitsiMeetExternalAPI`, call `JitsiBrowserPiPEmbed.attach(api)`.

   ```html
   <div id="conference"></div>
   <button id="open-pip" type="button">Picture in Picture</button>
   <script src="https://meet.example.com/external_api.js"></script>
   <script src="/assets/jitsi-meet-pip-embed.min.js?v=1.3.5"></script>
   <script>
       const api = new JitsiMeetExternalAPI('meet.example.com', {
           roomName: 'ExampleRoom',
           parentNode: document.getElementById('conference'),
           configOverwrite: { pip: { enableBrowserPiP: false } }
       });
       const pip = window.JitsiBrowserPiPEmbed.attach(api);

       document.getElementById('open-pip').addEventListener('click', () => {
           void pip.open();
       });

       function disposeConference() {
           pip.destroy();
           api.dispose();
       }
   </script>
   ```

The `pip.enableBrowserPiP: false` override leaves the plugin in charge of the window on Jitsi versions with built-in browser PiP. The plugin's button in Jitsi sends the open request to the SDK page via `postMessage`. The external button in the example is optional and calls `open()` directly from a click, which supplies browser activation if the in-frame button cannot open the window.

`pip.getState().connected` reports a trusted connection and `ready` indicates that the user has joined. Use `pip.close()` to close the window and `pip.destroy()` before `api.dispose()`. The existing meeting and its audio stay in the iframe. While PiP is open, a local WebRTC connection carries only the selected video tracks to the window. It uses tracks that Jitsi already has and leaves the meeting's media subscriptions in place. Both sides check the message origin, source window, and session.

With `autoOpen` enabled, the SDK page registers its Media Session handler after the user joins. In Chrome and Edge, test tab-switch opening over HTTPS with a live camera or microphone and Automatic Picture-in-Picture permission for the SDK page. The window opens when the browser sends `enterpictureinpicture`. `closeAutoOnReturn` closes an automatically opened window when the SDK page becomes visible again. Check delivery of the native browser event on your actual origins. See [iframe compatibility](docs/COMPATIBILITY.md#iframe-sdk).

### Set parent origins on the script tag

In Jitsi's `plugin.head.html`, you can put a comma-separated origin list on the script tag that loads the main plugin:

```html
<script src="/libs/jitsi-meet-pip.min.js?v=1.3.5"
        data-parent-origins="https://portal.example.com,https://portal2.example.com"></script>
```

An explicitly set `config.browserPip.allowedParentOrigins` takes precedence, including `[]`. If neither is set, no parent origin is trusted. The attribute belongs on the Jitsi plugin script, not on the SDK adapter.

From `1.3.4`, `data-parent-origins="*"`, `allowedParentOrigins: '*'`, or `allowedParentOrigins: ['*']` opts in to any HTTP or HTTPS parent, including non-loopback HTTP. Opaque origins such as `null` are not accepted because they cannot be addressed exactly. Explicit origin lists still accept HTTPS and local loopback HTTP. Use explicit origins unless embedding is otherwise limited to sites you trust: with `*`, any permitted embedding page can connect to the bridge, receive in-call video, and send call controls. Only the discovery announcement uses `*` as a message target. The handshake binds data and controls to the exact origin and window. This setting does not remove browser requirements for PiP or Auto PiP.

### Hide the PiP button for one iframe

Pass the value from your per-meeting configuration when you first attach the adapter:

```js
const customConfig = { browserPip: { showToolbarButton: false } };
const pip = JitsiBrowserPiPEmbed.attach(api, {
    showToolbarButton: customConfig.browserPip?.showToolbarButton
});
```

Only `false` overrides the button in the trusted iframe. Other meetings keep the Jitsi-side setting, and the adapter cannot show a button that the server configuration hides. When the parent browser does not support Document PiP, the adapter can still send the toolbar setting without starting a media connection. Auto PiP and `pip.open()` are unchanged. The setting is sent by the adapter, not through Jitsi's `configOverwrite`. Update both bundles for this behavior.

### Avatars hosted by the parent page

The optional `allowParentAvatarUrl(url)` callback in `JitsiBrowserPiPEmbed.attach(api, options)` controls avatar requests to the parent page's origin when the meeting runs in a cross-origin iframe. The adapter loads that image only when the callback returns `true`. Restrict approval to the application's dedicated avatar endpoint.

## Labels and localization

The standalone plugin does not read Jitsi language files. All UI labels are configured through `config.browserPip`. The example above provides an English localization; built-in defaults remain Russian, while the default window title is `PiP`.

| Field | Usage |
| --- | --- |
| `buttonText` | Jitsi toolbar button |
| `windowTitle` | Document PiP window title |
| `microphoneLabel`, `cameraLabel` | Initial accessible button names |
| `enableMicrophoneLabel`, `disableMicrophoneLabel` | Microphone button action |
| `enableCameraLabel`, `disableCameraLabel` | Camera button action |
| `returnToConferenceLabel` | Return to the main conference window |
| `hangupLabel` | End the call |
| `screenShareLabel`, `youLabel` | Active screen-share label, including a local share |
| `participantLabel` | Participant fallback name |
| `waitingParticipantLabel` | Empty lower-grid position `aria-label` |
| `noActiveSpeakerLabel` | Empty upper-slot `aria-label` and Video PiP fallback text |
| `noScreenShareLabel` | Retained configuration field for backward compatibility |
| `participantsLabel`, `lobbyLabel` | Dynamic counter labels |

An empty or whitespace-only label falls back to its built-in value. Auto PiP diagnostic messages about protocol, capture, and site permission are internal plugin messages and are not configurable UI labels.

## Behavior

- The first card in the lower grid is always the local user, followed by up to three active remote participants. The local camera is mirrored; if it is disabled, the card shows the participant name and initials. The maximum is four cards.
- The grid always contains two or four positions. With one or three real cards, the unused position is filled by an unlabeled participant icon placeholder.
- The area above the controls is always split into two equal sections: a featured-media tile at the top and participant cards at the bottom. Four cards use a `2×2` grid; two cards use one row and fill the lower section vertically.
- The initial Document PiP size is `240×480`. Chrome 130+ receives `preferInitialWindowPlacement: true`, preventing restoration of an older saved size. The user can still resize the window, and the browser may constrain it to available screen space.
- An active screen share is displayed in the large upper tile. Remote and local screen shares are supported; a separate desktop track does not replace the local camera card.
- When multiple screen shares exist, the plugin prefers the source on Jitsi's large stage, followed by the most recent remote or local share.
- Without an active share, the upper tile displays the dominant remote speaker, then a recent active speaker, then the first available remote participant. The featured participant is excluded from the lower grid before its four-card limit is applied, so the next participant fills the released position instead of duplicating the large tile.
- While a share is active, the lower grid returns to its normal selection. A speaking share owner can therefore appear by camera or avatar below while their shared screen remains above; a non-active owner is not inserted specially.
- If there is no remote participant, the upper tile displays an unlabeled participant icon. Starting and stopping a share does not change the outer layout.
- Shared video is not added as a participant card.
- If a participant has no active camera track, the plugin shows an avatar or initials.
- Audio remains in the main Jitsi document to avoid duplicate playback and echo.
- Controls are available for microphone, camera, returning to the conference, and hanging up. Enabled microphone and camera states use regular icons; disabled states use crossed-out icons and updated accessible action labels. Like the other PiP controls, the hangup button uses its own embedded SVG and does not depend on Jitsi toolbar DOM.
- A compact `Participants: N · In lobby: M` row appears below the controls. The labels come from `participantsLabel` and `lobbyLabel`, and the values update through the Redux subscription without reopening PiP. Screen-share and other virtual participants are excluded.
- With `closeAutoOnReturn` enabled, an automatically opened PiP window closes when the conference tab becomes visible again. A manually opened window remains open.
- If the user manually closes an automatically opened window, Auto PiP remains suppressed until the page is reloaded or the user joins a new conference. Manual PiP remains available.
- Where only standard Video PiP is available, it shows the active screen share or one active speaker with browser-provided controls.

Automatic opening is controlled by the browser. Chrome and Edge require a real `https://` URL (local `http://127.0.0.1` is not sufficient), an active camera or microphone capture, a Media Session handler, and Automatic Picture-in-Picture site permission. Manual opening requires a user gesture. The top-level page owns the Document PiP window. Trusted `localhost` and `127.0.0.1` origins are also usable for local manual development.

The plugin distinguishes Media Session reasons: `contentoccluded` opens an automatic window when the tab is hidden, while `useraction` is treated as a manual request from Chrome media controls. Local camera and microphone states are synchronized with Media Session. On a standalone Jitsi page, the plugin can show an Auto PiP diagnostic after the user returns. With the IFrame SDK, inspect `pip.getState().autoPiP` in the top-level page.

## Public API

```js
await window.JitsiBrowserPiP.open();
await window.JitsiBrowserPiP.close();
window.JitsiBrowserPiP.getState();
window.JitsiBrowserPiP.destroy();
```

`getState().autoPiP` exposes automatic-mode diagnostics: local capture activity, Media Session registration, secure-context and protocol eligibility, readiness, the last Chrome event reason, the last error, and the `suppressedByUser` flag.

`getState().screenShare` contains the active share identifier, label, and local flag, or is absent when no screen share is active.

`getState().participants` contains only the real participant cards currently selected for the lower grid. A remote participant featured in the upper tile is omitted until a screen share replaces that tile.

If the browser did not initiate Auto PiP itself, call `open()` directly from a user-action handler.

## Development and testing

```bash
npm install
npm run check
```

Run the checks in local Docker:

```bash
docker compose -p jitsi-meet-pip-test -f test/docker/compose.yml run --rm test
```

The command uses only the project directory. It does not publish images, deploy software, or write to external systems.

Use [test/jitsi/README.md](test/jitsi/README.md) to run a complete local Jitsi instance with the plugin. Auto PiP is available at `https://127.0.0.1:18443/` after trusting the local CA. Port `18000` remains available for manual PiP only.

Run `npm run build` and start the browser smoke test from the project directory.

```bash
docker run --rm --name jitsi-meet-pip-smoke \
  -p 127.0.0.1:4173:4173 \
  -p 127.0.0.1:4174:4173 \
  -v "$PWD:/workspace:ro" -w /workspace \
  node:24-bookworm node test/browser/server.mjs
```

Then open `http://127.0.0.1:4173/test/browser/`. The page contains a local mock Jitsi environment with four video streams and loads the same minified bundle intended for installation.

For the IFrame SDK smoke test, open `http://127.0.0.1:4173/test/browser/iframe.html`. The mock conference loads on port `4174`, which gives it a different origin. Once the adapter is ready, try opening PiP from both pages, switching speaker or screen share, and checking the video frame count and controls. Add `?preview=1` to see the rendered window on the test page and simulate the Media Session and return events. The preview still uses real WebRTC and cross-origin messaging. The browser's native Auto PiP event requires a separate HTTPS test. Use `?preview=1&blocked=1` to check that an unapproved parent cannot establish the bridge.

The contract test reads the adjacent `../jitsi-meet` directory by default. Override it with:

```bash
JITSI_SOURCE_DIR=/path/to/jitsi-meet npm run test:contract
```

## License

The project is distributed under the [MIT License](LICENSE). You may use, modify, publish, and distribute it as long as `Copyright (c) 2026 Dmitry Karasev <articks@gmail.com>` and the MIT License text are retained. See [License and authorship](docs/LEGAL.md) for details.

Additional documentation: [plan](docs/PLAN.md), [decisions](docs/DECISIONS.md), [compatibility](docs/COMPATIBILITY.md), [test results](docs/TEST_RESULTS.md), and [license and authorship](docs/LEGAL.md).
