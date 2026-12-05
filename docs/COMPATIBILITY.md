# Compatibility

[Русский](COMPATIBILITY.ru.md) | English

## Jitsi Meet

Target version: `2.0.11146`, tag `stable/jitsi-meet_11146`, commit `48d96e4`.

Verified contracts:

- `index.html` includes `plugin.head.html` after `app.bundle.min.js`.
- `app.js` exposes `window.APP` with `API` and `conference`.
- `BaseApp` exposes the Redux store as `APP.store`.
- `customToolbarButtons` are automatically included in the toolbar button list.
- Redux handles `OVERWRITE_CONFIG` and recalculates custom toolbar buttons after the plugin's late synchronization.
- Clicking a custom button invokes `APP.API.notifyToolbarButtonClicked`.
- Redux exposes `features/base/participants`, `features/base/tracks`, `features/large-video`, `features/video-layout`, and `features/lobby.knockingParticipants`. The adapter understands active participants, the local desktop track, virtual remote screen-share participants, and the lobby queue.

These are internal Jitsi interfaces. After upgrading Jitsi, run `npm run test:contract`, the browser smoke test, and the `test/jitsi/` integration test.

## IFrame SDK

| Setup | Selected mode |
| --- | --- |
| Standalone Jitsi page | Document PiP where supported, with standard Video PiP as fallback |
| Jitsi iframe directly inside a trusted top-level SDK page | The SDK adapter opens Document PiP after connecting to the iframe and once the user joins |
| Iframe without a supported, trusted adapter connection | Standard Video PiP inside the iframe if the browser and its permissions policy allow it |

Use the base plugin on the Jitsi page and the adapter on the SDK page. The plugin checks the immediate parent against `config.browserPip.allowedParentOrigins` or the main script's `data-parent-origins` attribute. The adapter accepts messages from the origin and window of the iframe returned by `api.getIFrame()`. The origin includes the scheme, hostname, and port. An explicit wildcard allows any HTTP(S) immediate parent with a non-opaque origin. Exact lists still require HTTPS or local loopback HTTP. Bridge data and commands use the exact origin and window. See [parent origin setup](../README.md#set-parent-origins-on-the-script-tag).

The top-level page needs Document PiP and WebRTC support for the full interface. One local WebRTC connection carries up to five existing video tracks while PiP is open. The original Jitsi connection, media subscriptions, and audio stay in the iframe. A parent without Document PiP can still request hiding the toolbar button without connecting to the media bridge.

The adapter registers Auto PiP on the SDK page after join when `autoOpen` is enabled. With an allowed parent configured, the plugin delegates Media Session to the top-level page. Turn off Jitsi's built-in browser PiP where present so that the embedded player does not compete for Media Session routing. Chrome and Edge decide whether to dispatch `enterpictureinpicture` based on protocol, active capture or eligible playback, and site permission. Check native tab-switch opening on the deployed origins. A visibility change can close an automatic window on return. A manual open from the SDK page needs a direct click.

## Browsers

| Capability | Chrome/Edge | Firefox with Document PiP | Safari |
| --- | --- | --- | --- |
| Multiple participants | Yes | When the API is available | No |
| Featured speaker or large screen share plus four participant positions | Yes | With Document PiP | No, one video only |
| Custom controls | Yes | When the API is available | No, system controls |
| Manual opening | Yes | When the API is available | When a supported API is available |
| Auto PiP | Media Session support, HTTPS, active capture, and site permission | Feature detection | Feature detection |
| Video PiP fallback | Yes | When the standard API is available | When the standard API is available |

Capabilities are selected through feature detection rather than User-Agent matching.

Standalone-window labels do not follow the current Jitsi language. Configure them explicitly through `config.browserPip`; built-in defaults are Russian, and the default title is `PiP`.

## Limitations

- The top-level page must call the Document PiP API. For an embedded meeting, this is the SDK page with the adapter.
- Manual Document PiP requires a secure context, including trusted local HTTP loopback origins.
- Chromium Auto PiP applies stricter protocol checks and accepts only `https://` or `file://`; `http://localhost` and `http://127.0.0.1` are not eligible.
- Browser policy or Permissions Policy can disable PiP completely.
- If standard Video PiP has neither a camera track nor `canvas.captureStream`, the fallback is temporarily unavailable.
- Sharing the Jitsi tab itself can produce an expected recursive mirror effect.
- The featured-media and lower-grid sections each occupy half of the content height above the controls. Without sharing, the featured remote speaker is excluded from the lower grid; during sharing, normal lower-grid selection resumes.
- The lobby count is limited to the `knockingParticipants` data Jitsi exposes to the current user; moderators normally receive the complete list.
- `preferInitialWindowPlacement` can force the initial `240×480` size only in Chrome 130+. Older Chromium versions may restore a user-selected size.
- Chromium controls the native Auto PiP request. The plugin cannot force it from `visibilitychange`.
- Chrome Auto PiP requires an active `getUserMedia` capture, a registered Media Session handler, and Automatic Picture-in-Picture site permission. Manual opening does not depend on capture.
