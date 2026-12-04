(() => {
    const params = new URLSearchParams(location.search);
    const previewMode = params.get('preview') === '1';
    const frameUrl = new URL('./iframe-jitsi.html', location.href);
    const get = id => document.getElementById(id);
    const show = (id, value) => {
        const element = get(id);
        const text = value || '—';

        if (element.textContent !== text) {
            element.textContent = text;
        }
    };

    if (![ '127.0.0.1', 'localhost' ].includes(location.hostname) || location.port !== '4173') {
        show('handshake', 'Откройте тест по адресу http://127.0.0.1:4173/test/browser/iframe.html.');
        return;
    }

    frameUrl.port = '4174';
    if (params.get('blocked') === '1') {
        frameUrl.searchParams.set('blocked', '1');
    }
    if (previewMode) {
        frameUrl.searchParams.set('preview', '1');
    }
    show('host-origin', location.origin);
    show('jitsi-origin', frameUrl.origin);

    if (previewMode) {
        const previewFrame = get('preview-frame');
        const actions = new Map();
        let currentWindow = null;
        let visibility = 'visible';

        get('preview-tools').hidden = false;
        const documentPiP = new EventTarget();

        Object.defineProperty(documentPiP, 'window', { get: () => currentWindow });
        documentPiP.requestWindow = async options => {
            currentWindow?.close();
            const previewDocument = previewFrame.contentDocument;
            const events = new EventTarget();
            let closed = false;

            previewDocument.head.replaceChildren();
            previewDocument.body.replaceChildren();
            previewFrame.style.width = `${options?.width ?? 240}px`;
            previewFrame.style.height = `${options?.height ?? 480}px`;
            previewFrame.hidden = false;
            const previewWindow = {
                document: previewDocument,
                get closed() { return closed; },
                MediaStream: previewFrame.contentWindow.MediaStream,
                addEventListener: events.addEventListener.bind(events),
                removeEventListener: events.removeEventListener.bind(events),
                close() {
                    if (closed) {
                        return;
                    }
                    closed = true;
                    currentWindow = null;
                    previewFrame.hidden = true;
                    events.dispatchEvent(new Event('pagehide'));
                }
            };

            currentWindow = previewWindow;
            return previewWindow;
        };
        Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: documentPiP });
        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            value: {
                setActionHandler(action, handler) {
                    if (handler) {
                        actions.set(action, handler);
                    } else {
                        actions.delete(action);
                    }
                }
            }
        });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });

        const changeVisibility = state => {
            visibility = state;
            document.dispatchEvent(new Event('visibilitychange'));
        };

        get('auto-open').addEventListener('click', () => {
            changeVisibility('hidden');
            const handler = actions.get('enterpictureinpicture');

            if (!handler) {
                show('last-action', 'Обработчик Auto PiP ещё не зарегистрирован.');
                return;
            }
            handler({
                action: 'enterpictureinpicture',
                enterPictureInPictureReason: 'contentoccluded',
                reason: 'contentoccluded'
            });
            show('last-action', 'Передано тестовое событие Chrome Auto PiP.');
        });
        get('auto-return').addEventListener('click', () => {
            changeVisibility('visible');
            show('last-action', 'Передано тестовое событие возврата.');
        });
    }

    const frame = document.createElement('iframe');
    const listeners = new Map();
    let joined;
    const api = {
        getIFrame: () => frame,
        addListener(event, listener) {
            const handlers = listeners.get(event) ?? new Set();

            handlers.add(listener);
            listeners.set(event, handlers);
        },
        removeListener(event, listener) {
            listeners.get(event)?.delete(listener);
        }
    };

    api.addEventListener = api.addListener;
    api.removeEventListener = api.removeListener;
    frame.title = 'Конференция Jitsi на другом origin';
    frame.allow = 'autoplay; picture-in-picture';
    frame.src = frameUrl.href;

    if (previewMode) {
        get('preview-share').addEventListener('click', () => {
            frame.contentWindow.postMessage({ type: 'jitsi-pip-smoke-toggle-share' }, frameUrl.origin);
        });
        get('preview-mic').addEventListener('click', () => {
            window.documentPictureInPicture?.window?.document.querySelector('.jmp-controls button')?.click();
        });
    }

    const emit = event => listeners.get(event)?.forEach(listener => listener());

    window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow || event.origin !== frameUrl.origin
                || event.data?.type !== 'jitsi-pip-smoke-conference-state') {
            return;
        }

        const { audioMuted, joined: stillJoined, mode, videoMuted } = event.data;

        show('call-state', stillJoined
            ? `Подключена · микрофон ${audioMuted ? 'выключен' : 'включён'} · камера ${videoMuted ? 'выключена' : 'включена'} · ${mode}`
            : 'Завершена');
        if (joined !== stillJoined) {
            joined = stillJoined;
            if (joined) {
                emit('videoConferenceJoined');
            } else {
                emit('videoConferenceLeft');
                emit('readyToClose');
            }
        }
    });

    get('conference').append(frame);
    if (!window.JitsiBrowserPiPEmbed) {
        show('handshake', 'Сборка адаптера отсутствует. Выполните npm run build.');
        return;
    }
    const adapter = window.JitsiBrowserPiPEmbed.attach(api);
    let destroyed = false;
    const videoStats = new Map();

    function updateStatus() {
        const state = adapter.getState();
        const pipWindow = window.documentPictureInPicture?.window;
        const pipDocument = pipWindow && !pipWindow.closed ? pipWindow.document : null;
        const visibleVideos = Array.from(pipDocument?.querySelectorAll('video') ?? [])
            .filter(video => !video.hidden && video.srcObject);

        for (const [ video, stats ] of videoStats) {
            if (!visibleVideos.includes(video)) {
                video.cancelVideoFrameCallback?.(stats.callback);
                videoStats.delete(video);
            }
        }
        for (const video of visibleVideos) {
            if (!videoStats.has(video) && video.requestVideoFrameCallback) {
                const stats = { frames: 0 };
                const onFrame = () => {
                    stats.frames += 1;
                    stats.callback = video.requestVideoFrameCallback(onFrame);
                };

                stats.callback = video.requestVideoFrameCallback(onFrame);
                videoStats.set(video, stats);
            }
        }

        const videosWithFrames = visibleVideos.filter(video => video.videoWidth > 0
            && (videoStats.get(video)?.frames > 0 || video.getVideoPlaybackQuality?.().totalVideoFrames > 0));
        const tiles = Array.from(pipDocument?.querySelectorAll('.jmp-grid .jmp-name') ?? [])
            .map(element => element.textContent).join(', ');

        show('handshake', destroyed ? 'Отключён'
            : !state.supported ? 'Document PiP недоступен'
            : state.ready ? 'Готов' : 'Ожидание iframe');
        show('pip-status', state.open
            ? state.automatic ? 'Открыто автоматически' : 'Открыто вручную'
            : 'Закрыто');
        show('featured', pipDocument?.querySelector('.jmp-screen-share-label')?.textContent);
        show('tiles', tiles);
        show('counts', pipDocument?.querySelector('.jmp-participant-counts')?.textContent);
        show('video-frames', `${videosWithFrames.length}/${visibleVideos.length}`);
        show('last-error', state.lastError);
        get('open').disabled = destroyed || !state.supported || !state.ready;
        get('close').disabled = destroyed || !state.open;
        get('close-window').disabled = !pipDocument;
        get('destroy').disabled = destroyed;
        get('preview-share').disabled = !state.ready;
        get('preview-mic').disabled = !state.open;
    }

    get('open').addEventListener('click', () => {
        void adapter.open().then(opened => {
            show('last-action', opened ? 'Ручное открытие выполнено.' : 'Ручное открытие не выполнено.');
            updateStatus();
        }).catch(error => {
            show('last-action', `Ручное открытие не выполнено: ${error.message}`);
        });
    });
    get('close').addEventListener('click', () => {
        adapter.close();
        show('last-action', 'Вызван close() адаптера.');
        updateStatus();
    });
    get('close-window').addEventListener('click', () => {
        window.documentPictureInPicture?.window?.close();
        show('last-action', 'Закрыто само окно PiP.');
        updateStatus();
    });
    get('destroy').addEventListener('click', () => {
        adapter.destroy();
        destroyed = true;
        show('last-action', 'Адаптер отключён, iframe остался на месте.');
        updateStatus();
    });
    updateStatus();
    window.setInterval(updateStatus, 200);
})();
