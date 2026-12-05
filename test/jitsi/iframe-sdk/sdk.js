(() => {
    const get = id => document.getElementById(id);
    const params = new URLSearchParams(location.search);

    if (params.get('other-tab') === '1') {
        get('sdk-page').hidden = true;
        get('other-tab').hidden = false;
        return;
    }

    const hideToolbar = params.get('hide-toolbar') === '1';
    const customConfig = hideToolbar ? { browserPip: { showToolbarButton: false } } : undefined;

    get(hideToolbar ? 'hide-toolbar' : 'default-toolbar').setAttribute('aria-current', 'page');
    get('toolbar-mode').textContent = hideToolbar
        ? 'Режим без кнопки PiP в панели Jitsi'
        : 'Стандартный режим кнопки PiP в панели Jitsi';

    const show = (id, value) => {
        const element = get(id);
        const text = String(value ?? '—');

        if (element.textContent !== text) {
            element.textContent = text;
        }
    };
    let api;
    let pip;
    let joined = false;
    let error;

    function render() {
        const state = pip?.getState();

        show('handshake', state?.connected ?? false);
        show('joined', joined);
        show('ready', state?.ready ?? false);
        show('handlerRegistered', state?.autoPiP.handlerRegistered ?? false);
        show('captureActive', state?.autoPiP.captureActive ?? false);
        show('eventReceived', state?.autoPiP.eventReceived ?? false);
        show('pipOpen', state?.open ?? false);
        show('automatic', state?.automatic ?? false);
        show('lastError', error ?? state?.lastError);
        get('join').disabled = Boolean(api);
        get('open-pip').disabled = !state?.ready;
        get('close-pip').disabled = !state?.open;
    }

    function disposeConference() {
        const attachment = pip;
        const conference = api;

        pip = undefined;
        api = undefined;
        joined = false;
        attachment?.destroy();
        conference?.dispose();
    }

    get('join').addEventListener('click', () => {
        error = undefined;
        try {
            api = new window.JitsiMeetExternalAPI('127.0.0.1:18443', {
                roomName: 'PiPSdkAutoTest',
                parentNode: get('conference'),
                userInfo: { displayName: 'Тест SDK' },
                configOverwrite: {
                    startWithAudioMuted: true,
                    startWithVideoMuted: true,
                    prejoinConfig: { enabled: false },
                    pip: { enableBrowserPiP: false }
                }
            });
            pip = window.JitsiBrowserPiPEmbed.attach(api, {
                showToolbarButton: customConfig?.browserPip?.showToolbarButton
            });
            api.addListener('videoConferenceJoined', () => {
                joined = true;
                render();
            });
            api.addListener('videoConferenceLeft', () => {
                joined = false;
                render();
            });
            api.addListener('readyToClose', () => {
                disposeConference();
                render();
            });
        } catch (caught) {
            disposeConference();
            error = String(caught);
        }
        render();
    });
    get('open-pip').addEventListener('click', () => {
        error = undefined;
        void pip?.open().then(render).catch(caught => {
            error = String(caught);
            render();
        });
    });
    get('close-pip').addEventListener('click', () => {
        pip?.close();
        render();
    });
    window.addEventListener('pagehide', disposeConference);

    render();
    window.setInterval(render, 250);
})();
