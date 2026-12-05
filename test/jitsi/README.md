# Local Jitsi with Browser PiP

[Русский](README.ru.md) | English

This stack uses the official `stable-11146-1` Docker images and the adjacent `jitsi-meet-docker/docker-compose.yml` file without modifying it.

## Start

From the `jitsi-meet-pip` root:

```bash
cp test/jitsi/.env.example test/jitsi/.env
# Replace CONFIG and PIP_PROJECT_DIR in test/jitsi/.env with absolute paths for this checkout.

bash test/jitsi/generate-local-cert.sh

docker compose \
  --project-name jitsi-meet-pip-local \
  --env-file test/jitsi/.env \
  -f ../jitsi-meet-docker/docker-compose.yml \
  -f test/jitsi/override.yml \
  up -d web prosody jicofo jvb
```

The certificate script creates a dedicated local CA and a certificate with SAN entries for `localhost` and `127.0.0.1`. Files remain under the ignored `test/jitsi/config/` directory and are not uploaded anywhere.

To make Chrome treat the origin as secure, open `test/jitsi/config/local-ca/ca.crt` in Keychain Access, add it to the login keychain, set the certificate to Always Trust, and fully restart Chrome.

Open `https://127.0.0.1:18443/`, create a room, and join it from another browser or private window. The Picture-in-Picture button appears in the toolbar after joining.

The stack uses relative BOSH and disables XMPP WebSocket. `http://127.0.0.1:18000/` remains available for manual PiP, but Chromium intentionally rejects Auto PiP for every `http://` origin, including loopback.

## Auto PiP verification

1. Use a regular desktop Chrome or Edge window, not Incognito or InPrivate.
2. Confirm the address begins with `https://127.0.0.1:18443/` and Chrome reports no certificate error.
3. Join a room, enable at least the microphone or camera, and grant capture permission.
4. Switch to another tab. On the first eligible attempt, Chromium displays its native Automatic Picture-in-Picture permission prompt.
5. If no prompt appears, return to Jitsi. The plugin displays a diagnostic for the missing condition.
6. Permission can be enabled manually through the site controls next to the address bar: Automatic Picture-in-Picture → Allow.

After updating the plugin, fully reload the room. The test page loads `jitsi-meet-pip.min.js?v=1.3.4`, because Jitsi Nginx caches files under `/libs/` for one year.

Inspect readiness in the page console:

```js
JitsiBrowserPiP.version
JitsiBrowserPiP.getState().autoPiP
```

Before switching tabs, expect `version === "1.3.4"`, `protocolEligible === true`, `secureContext === true`, `handlerRegistered === true`, `captureActive === true`, and `ready === true`.

To check Auto PiP without the toolbar button, set `showToolbarButton: false` in `plugin.head.html` and reload the room. The plugin button should be absent from the toolbar and More actions menu, while Auto PiP readiness stays unchanged.

## IFrame SDK on two HTTPS origins

This fixture runs the real Jitsi room on `https://127.0.0.1:18443` and the IFrame SDK page on `https://127.0.0.1:18444`. Different ports make these separate origins. The fixture uses `test/jitsi/.env` and the local certificate described above, both built PiP bundles from `dist/`, and the locally available `stable-11509-1` Jitsi and `nginx:1.30.4-alpine` images. It has a separate Docker project and config directory. It cannot run alongside the standalone test stack because they share the Jitsi port bindings.

The Jitsi-side script tag sets `data-parent-origins="https://127.0.0.1:18444"` in `plugin.head.html`. This keeps the local fixture limited to the SDK origin while exercising attribute-based configuration.

From the plugin repository root:

```bash
pip_sdk_compose() {
  PIP_PROJECT_DIR="$PWD" CONFIG="$PWD/test/jitsi/config/iframe-sdk" \
    JITSI_IMAGE_VERSION=stable-11509-1 docker compose \
    --project-name jitsi-meet-pip-iframe --env-file test/jitsi/.env \
    -f ../jitsi-meet-docker-master/docker-compose.yml \
    -f test/jitsi/override.yml -f test/jitsi/iframe-sdk/compose.yml "$@"
}
pip_sdk_compose up -d --pull never web prosody jicofo jvb sdk
```

Adjust the path to the adjacent Docker checkout if it has a different name. To stop only the SDK test stack, run `pip_sdk_compose down` in the same shell from the plugin root.

1. Open [the SDK page](https://127.0.0.1:18444/) in a regular desktop Chrome window. The browser must trust the local certificate on both origins. Click **Войти** (Join).
2. In the embedded meeting, enable the camera or microphone and grant capture permission. Confirm the page reports `true` for the iframe connection, adapter readiness, Auto PiP handler, and capture.
3. Switch to another tab. The **Открыть другую вкладку** link opens a blank test tab. If Chrome asks for Automatic Picture-in-Picture permission, allow it for the **SDK page** (`18444`) and retry if needed.
4. On return, **Событие Auto PiP получено** shows whether Chrome delivered the event. If `false`, the browser did not hand off an automatic opening. If `true` but the window failed to open, check **Последняя ошибка**. A window that did open automatically closes on return to the SDK tab by default.

To compare toolbar visibility, first join from [the default SDK page](https://127.0.0.1:18444/) and check that the Jitsi button is present. Leave, then join from [the SDK page with a hidden button](https://127.0.0.1:18444/?hide-toolbar=1). Once the adapter connects, the plugin button should be absent both from the toolbar and the More actions menu. Other controls, the external **Открыть PiP** button, and the Auto PiP checks above are unchanged.

## PiP window verification

1. Fully reload the room and confirm `JitsiBrowserPiP.version === "1.3.4"`.
2. Open PiP without screen sharing. Confirm the active remote speaker is in the large upper tile and is absent from the lower grid; if their camera is disabled, the large tile must show an avatar or initials.
3. With one or three real cards, confirm the unused position contains only a participant icon; the final grid must contain two or four positions.
4. Share another window, the whole screen, or a tab, locally or remotely. The share must replace the active speaker in the upper half above the participant grid.
5. Inspect `JitsiBrowserPiP.getState().screenShare`; a local share must report `local === true`.
6. While the share owner is speaking, confirm their camera or avatar is available in the lower grid. A share owner who is not active must not be inserted specially.
7. Stop sharing. The desktop track must detach, the active remote speaker must return to the upper tile, and that speaker must disappear from the lower grid without changing the outer layout.
8. Confirm four cards form a `2×2` grid and two cards form one row filling the lower section vertically.
9. Chrome 130+ should open near `240×480`; the browser may constrain the size to available screen space. Older Chromium versions may restore a user-selected size.
10. Toggle microphone and camera from both Jitsi and PiP. Enabled states must use regular icons and muted states crossed-out icons.
11. Verify the bottom `Participants: N · In lobby: M` row using English `config.browserPip` labels. Values must change without reopening PiP when participants join or leave and lobby users appear or are admitted.
12. Change several label fields in `plugin.head.html`, fully reload the room, and verify the toolbar, PiP title, control tooltips, share label, and counters. The complete field list is in the root [README](../../README.md).

Sharing the Jitsi tab itself produces an expected recursive mirror effect.

## Status and logs

```bash
docker compose --project-name jitsi-meet-pip-local --env-file test/jitsi/.env \
  -f ../jitsi-meet-docker/docker-compose.yml -f test/jitsi/override.yml ps

docker compose --project-name jitsi-meet-pip-local --env-file test/jitsi/.env \
  -f ../jitsi-meet-docker/docker-compose.yml -f test/jitsi/override.yml logs --tail=100
```

## Stop

```bash
docker compose --project-name jitsi-meet-pip-local --env-file test/jitsi/.env \
  -f ../jitsi-meet-docker/docker-compose.yml -f test/jitsi/override.yml down
```

All published TCP ports and JVB UDP bind only to `127.0.0.1`. Configuration and data remain under `test/jitsi/config/`.

If the local CA is no longer needed, remove “Jitsi Meet PiP Local Development CA” through Keychain Access, then delete the ignored `test/jitsi/config/local-ca/` directory.
