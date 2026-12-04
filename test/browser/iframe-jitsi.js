(() => {
    const get = id => document.getElementById(id);
    const conference = window.APP.conference;
    const plugin = window.JitsiBrowserPiP;
    const canReport = [ '127.0.0.1', 'localhost' ].includes(location.hostname)
        && location.port === '4174' && window.parent !== window;
    let lastStatus;

    get('iframe-open').addEventListener('click', () => {
        window.APP.API.notifyToolbarButtonClicked('browser-pip', false);
    });
    get('rotate').addEventListener('click', window.__mockJitsi.rotateSpeaker);
    get('screen').addEventListener('click', window.__mockJitsi.toggleScreenShare);
    get('leave').addEventListener('click', conference.hangup);
    get('join').addEventListener('click', window.__mockJitsi.join);

    if (canReport && new URLSearchParams(location.search).get('preview') === '1') {
        window.addEventListener('message', event => {
            if (event.source === window.parent && event.origin === fixtureParent.origin
                    && event.data?.type === 'jitsi-pip-smoke-toggle-share' && conference.isJoined()) {
                window.__mockJitsi.toggleScreenShare();
            }
        });
    }

    function updateStatus() {
        const state = plugin?.getState();
        const status = {
            type: 'jitsi-pip-smoke-conference-state',
            audioMuted: conference.isLocalAudioMuted(),
            joined: conference.isJoined(),
            mode: state?.mode ?? 'скрипт не загружен',
            open: state?.open === true,
            screenShare: state?.screenShare?.label,
            videoMuted: conference.isLocalVideoMuted()
        };
        const currentStatus = JSON.stringify(status);

        if (lastStatus === currentStatus) {
            return;
        }
        lastStatus = currentStatus;
        get('iframe-status').textContent = status.joined
            ? `Режим внутри iframe: ${status.mode}${status.open ? ' (открыто)' : ''} · ${status.screenShare || 'Демонстрации нет'}`
            : 'Конференция завершена';
        get('iframe-open').disabled = !plugin || !status.joined;
        get('rotate').disabled = !status.joined;
        get('screen').disabled = !status.joined;
        get('leave').disabled = !status.joined;
        get('join').disabled = status.joined;
        if (canReport) {
            window.parent.postMessage(status, fixtureParent.origin);
        }
    }

    window.APP.store.subscribe(updateStatus);
    updateStatus();
    window.setInterval(updateStatus, 200);
})();
