import { afterEach, describe, expect, it, vi } from 'vitest';

import { BUTTON_ID, DEFAULT_CONFIG, normalizeConfig } from '../src/config';
import { IframePiPHost } from '../src/iframe/host';
import type { IFrameSdkApi } from '../src/iframe/host';
import { BRIDGE_CHANNEL, readIframeMessage, sendIframeMessage } from '../src/iframe/protocol';
import type { IframeStatus } from '../src/iframe/protocol';
import { JitsiMeetPiPPlugin } from '../src/plugin';
import type { BrowserPiPConfig, JitsiGlobalConfig, JitsiHostWindow, JitsiStore } from '../src/types';

const MEET_ORIGIN = 'https://meet.example.test:8443';
const SESSION_EVENT = 'enterpictureinpicture';
const JOINED: IframeStatus = {
    audioActive: true,
    autoOpen: true,
    captureActive: true,
    closeAutoOnReturn: true,
    joined: true,
    videoActive: false
};

type PiPHandler = (details?: { enterPictureInPictureReason?: string; reason?: string; }) => void;

const cleanups: (() => void)[] = [];

function override(object: object, key: string, value: unknown): void {
    const previous = Object.getOwnPropertyDescriptor(object, key);

    Object.defineProperty(object, key, { configurable: true, value });
    cleanups.push(() => {
        if (previous) {
            Object.defineProperty(object, key, previous);
        } else {
            Reflect.deleteProperty(object, key);
        }
    });
}

function makeFrame(owner = document): HTMLIFrameElement {
    const frame = owner.createElement('iframe');

    owner.body.append(frame);
    // Keep an initialized jsdom window without fetching the simulated meeting.
    override(frame, 'src', `${MEET_ORIGIN}/Room`);
    cleanups.push(() => frame.remove());
    return frame;
}

function makePiPWindow() {
    const events = new EventTarget();
    const pipDocument = document.implementation.createHTMLDocument('PiP');
    const fake = {
        addEventListener: events.addEventListener.bind(events),
        close: vi.fn(() => dismiss()),
        closed: false,
        document: pipDocument
    };

    function dismiss(): void {
        if (!fake.closed) {
            fake.closed = true;
            events.dispatchEvent(new Event('pagehide'));
        }
    }

    return { close: fake.close, dismiss, document: pipDocument, window: fake as unknown as Window };
}

function makeMediaSession() {
    const handlers = new Map<string, PiPHandler>();

    return {
        getHandler: () => handlers.get(SESSION_EVENT),
        setActionHandler: vi.fn((action: string, handler: PiPHandler | null) => {
            if (handler) {
                handlers.set(action, handler);
            } else {
                handlers.delete(action);
            }
        }),
        setCameraActive: vi.fn(),
        setMicrophoneActive: vi.fn()
    };
}

function setVisibility(value: DocumentVisibilityState): void {
    override(document, 'visibilityState', value);
    document.dispatchEvent(new Event('visibilitychange'));
}

function sendMessage(target: Window, source: Window | null, origin: string, message: Record<string, unknown>): void {
    target.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, protocol: 1, ...message }, origin, source
    }));
}

type AttachHost = (api: IFrameSdkApi) => IframePiPHost;

function makeAttachment(attach?: AttachHost) {
    const top = window as unknown as JitsiHostWindow;
    const frame = makeFrame();
    const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => undefined);
    const listeners = new Map<string, () => void>();
    const api = {
        addListener: vi.fn((event: string, handler: () => void) => listeners.set(event, handler)),
        getIFrame: () => frame,
        removeListener: vi.fn((event: string) => listeners.delete(event))
    };
    const host = attach ? attach(api) : new IframePiPHost(top, frame, api);
    const connection = post.mock.calls.find(([ message ]) => message.type === 'hello')?.[0].connection as string;

    cleanups.push(() => host.destroy());

    function receive(message: Record<string, unknown>, origin = MEET_ORIGIN, source = frame.contentWindow!): void {
        sendMessage(top, source, origin, { connection, ...message });
    }

    function status(changes: Partial<IframeStatus> = {}): void {
        receive({ lang: 'en', labels: { windowTitle: 'Embedded PiP' }, status: { ...JOINED, ...changes }, type: 'status' });
    }

    return { api, connection, frame, host, listeners, post, receive, status };
}

function makeHost(attach?: AttachHost) {
    const top = window as unknown as JitsiHostWindow;
    const mediaSession = makeMediaSession();
    const pip = makePiPWindow();
    const requestWindow = vi.fn<() => Promise<Window>>().mockResolvedValue(pip.window);
    const closePeer = vi.fn();

    override(top, 'documentPictureInPicture', { requestWindow });
    override(top, 'RTCPeerConnection', class {
        close = closePeer;
    });
    override(top.navigator, 'mediaSession', mediaSession);

    return { ...makeAttachment(attach), closePeer, mediaSession, pip, requestWindow };
}

function startEmbeddedPlugin(
        frame: HTMLIFrameElement,
        autoOpen: boolean,
        options: Partial<Pick<BrowserPiPConfig, 'allowedParentOrigins' | 'showToolbarButton'>> = {}
) {
    const child = frame.contentWindow as unknown as JitsiHostWindow;
    const listeners = new Set<() => void>();
    const existing = { icon: '/existing.svg', id: 'existing', text: 'Existing' };
    let toolbarConfig: JitsiGlobalConfig = { customToolbarButtons: [ existing ] };
    const store: JitsiStore = {
        dispatch: action => {
            toolbarConfig = { ...toolbarConfig, ...action.config };
            listeners.forEach(listener => listener());
        },
        getState: () => ({ 'features/base/config': toolbarConfig }),
        subscribe: listener => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
    const parentOrigin = child.parent.location.origin;
    const config = normalizeConfig({ allowedParentOrigins: [ parentOrigin ], ...options, autoOpen });
    const createMediaPeer = vi.fn(function MediaPeer() {});
    const mediaSession = makeMediaSession();
    const plugin = new JitsiMeetPiPPlugin(child, config);

    override(child, 'RTCPeerConnection', createMediaPeer);
    override(child.navigator, 'mediaSession', mediaSession);
    override(child, 'APP', { API: {}, conference: { isJoined: () => true }, store });
    vi.spyOn(child.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(child.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    cleanups.push(() => plugin.destroy());
    plugin.start();

    return {
        buttonIds: () => toolbarConfig.customToolbarButtons?.map(button => button.id),
        createMediaPeer,
        mediaSession,
        plugin,
        receive: (message: Record<string, unknown>, origin = parentOrigin, source: Window | null = child.parent) =>
            sendMessage(child, source, origin, message)
    };
}

afterEach(() => {
    cleanups.reverse().forEach(cleanup => cleanup());
    cleanups.length = 0;
});

describe('IFrame SDK PiP integration', () => {
    it('sends the toolbar override only to its iframe and preserves Auto PiP preferences', async () => {
        await import('../src/iframe/index');

        const embed = Reflect.get(window, 'JitsiBrowserPiPEmbed') as {
            attach: (api: IFrameSdkApi, options?: { showToolbarButton?: boolean; }) => IframePiPHost;
        };
        const hidden = makeHost(api => embed.attach(api, { showToolbarButton: false }));
        const visible = makeAttachment(api => embed.attach(api));
        const parentPost = vi.spyOn(hidden.frame.contentWindow!.parent, 'postMessage').mockImplementation(() => undefined);
        const hiddenPlugin = startEmbeddedPlugin(hidden.frame, true);
        const visiblePlugin = startEmbeddedPlugin(visible.frame, false);

        function hello(fixture: ReturnType<typeof makeAttachment>): Record<string, unknown> {
            const lastCall = fixture.post.mock.calls[fixture.post.mock.calls.length - 1];

            expect(lastCall[1]).toBe(MEET_ORIGIN);
            expect(lastCall[0]).toMatchObject({ connection: fixture.connection, type: 'hello' });
            return lastCall[0];
        }

        expect(hidden.connection).not.toBe(visible.connection);
        const hiddenHello = hello(hidden);
        const visibleHello = hello(visible);

        expect(hiddenHello).toHaveProperty('showToolbarButton', false);
        expect(visibleHello).not.toHaveProperty('showToolbarButton');
        expect(hiddenPlugin.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);
        expect(visiblePlugin.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);

        hiddenPlugin.receive(hiddenHello, `${window.location.origin}:8443`);
        expect(hiddenPlugin.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);
        hiddenPlugin.receive(hiddenHello);
        visiblePlugin.receive(visibleHello);

        expect(hiddenPlugin.buttonIds()).toEqual([ 'existing' ]);
        expect(visiblePlugin.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);
        expect(parentPost).toHaveBeenCalledWith(expect.objectContaining({
            connection: hidden.connection, status: expect.objectContaining({ autoOpen: true }), type: 'status'
        }), window.location.origin);
        expect(parentPost).toHaveBeenCalledWith(expect.objectContaining({
            connection: visible.connection, status: expect.objectContaining({ autoOpen: false }), type: 'status'
        }), window.location.origin);

        const visibleMessages = visible.post.mock.calls.length;

        hidden.receive({ type: 'available' });
        expect(hello(hidden)).toHaveProperty('showToolbarButton', false);
        expect(visible.post).toHaveBeenCalledTimes(visibleMessages);
        hiddenPlugin.receive(hello(hidden));
        expect(hiddenPlugin.buttonIds()).toEqual([ 'existing' ]);
        expect(visiblePlugin.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);
    });

    it('decodes an explicit false toolbar flag without changing the existing hello envelope', () => {
        const hello = { connection: 'test-connection', type: 'hello' };
        const envelope = { ...hello, channel: BRIDGE_CHANNEL, protocol: 1 };

        expect(readIframeMessage({ ...envelope, showToolbarButton: false }))
            .toEqual({ ...hello, showToolbarButton: false });
        for (const value of [ undefined, true, 'false', null, 0, {} ]) {
            expect(readIframeMessage({ ...envelope, showToolbarButton: value })).toEqual(hello);
        }
    });

    it.each([
        'https://arbitrary-embed.example.test:8443',
        'http://sdk.example.localhost:8080',
        'http://arbitrary-embed.example.test:8080'
    ])('discovers and then binds the wildcard parent to %s', async origin => {
        const frame = makeFrame();
        const stranger = makeFrame().contentWindow!;
        const parentPost = vi.spyOn(frame.contentWindow!.parent, 'postMessage').mockImplementation(() => undefined);
        const embedded = startEmbeddedPlugin(frame, true, { allowedParentOrigins: [ '*' ] });
        const connection = 'wildcard-connection';
        const hello = { connection, showToolbarButton: false, type: 'hello' };

        expect(parentPost).toHaveBeenCalledExactlyOnceWith({ channel: BRIDGE_CHANNEL, protocol: 1, type: 'available' }, '*');

        embedded.receive(hello, origin, stranger);
        embedded.receive(hello, origin, null);
        embedded.receive(hello, 'null');
        embedded.receive(hello, `${origin}/path`);

        expect(parentPost).toHaveBeenCalledOnce();
        expect(embedded.buttonIds()).toEqual([ 'existing', BUTTON_ID ]);
        embedded.receive(hello, origin);

        expect(embedded.buttonIds()).toEqual([ 'existing' ]);
        expect(embedded.plugin.getState().mode).toBe('document');
        expect(parentPost).toHaveBeenLastCalledWith(expect.objectContaining({
            connection, status: expect.objectContaining({ autoOpen: true, joined: true }), type: 'status'
        }), origin);

        embedded.receive({ hidden: false, type: 'toolbar-preference' }, origin);
        expect(embedded.buttonIds()).toEqual([ 'existing' ]);

        const opening = embedded.plugin.open();

        expect(parentPost).toHaveBeenLastCalledWith(expect.objectContaining({ connection, type: 'request-open' }), origin);
        const failure = { connection, error: 'Test failure', type: 'open-failed' };

        embedded.receive(failure, origin, stranger);
        embedded.receive(failure, origin, null);
        embedded.receive(failure, 'null');
        embedded.receive(failure, origin.replace(/:\d+$/u, ''));
        embedded.receive({ ...failure, connection: 'unrelated-connection' }, origin);
        expect(embedded.plugin.getState().pending).toBe(true);

        embedded.receive(failure, origin);
        await expect(opening).resolves.toBe(false);
        expect(embedded.plugin.getState().pending).toBe(false);
        expect(parentPost.mock.calls.map(([, targetOrigin ]) => targetOrigin)).toEqual([ '*', origin, origin ]);
    });

    it.each([ true, false ])('keeps toolbar preferences cosmetic without Document PiP (default %s)', async showToolbarButton => {
        const top = window as unknown as JitsiHostWindow;
        const mediaSession = makeMediaSession();
        const createMediaPeer = vi.fn(function MediaPeer() {});

        override(top, 'documentPictureInPicture', undefined);
        override(top.crypto, 'randomUUID', undefined);
        override(top, 'RTCPeerConnection', createMediaPeer);
        override(top.navigator, 'mediaSession', mediaSession);

        const fixture = makeAttachment(api => new IframePiPHost(top, api.getIFrame(), api, { showToolbarButton: false }));
        const parentPost = vi.spyOn(fixture.frame.contentWindow!.parent, 'postMessage').mockImplementation(() => undefined);
        const stranger = makeFrame().contentWindow!;
        const embedded = startEmbeddedPlugin(fixture.frame, true, { allowedParentOrigins: [ '*' ], showToolbarButton });
        const origin = 'http://sdk.example.localhost:8080';
        const originalButtonIds = showToolbarButton ? [ 'existing', BUTTON_ID ] : [ 'existing' ];
        const preference = { channel: BRIDGE_CHANNEL, hidden: true, protocol: 1, type: 'toolbar-preference' };

        expect(embedded.buttonIds()).toEqual(originalButtonIds);
        fixture.receive({ type: 'available' });
        expect(fixture.post).toHaveBeenLastCalledWith(preference, MEET_ORIGIN);
        expect(fixture.post.mock.calls.every(([ message ]) => message.type === 'toolbar-preference')).toBe(true);

        embedded.receive(preference, 'null');
        embedded.receive(preference, origin, stranger);
        embedded.receive({ ...preference, hidden: 'true' }, origin);
        expect(embedded.buttonIds()).toEqual(originalButtonIds);
        embedded.receive(preference, origin);
        expect(embedded.buttonIds()).toEqual([ 'existing' ]);

        const connection = 'unconnected';

        embedded.receive({ automatic: true, connection, type: 'opened', windowId: 'unopened' }, origin);
        fixture.receive({ connection, labels: {}, lang: 'en', status: JOINED, type: 'status' });
        expect(embedded.plugin.getState()).toMatchObject({ mode: 'none', open: false, pending: false });
        expect(fixture.host.getState()).toMatchObject({ connected: false, open: false, ready: false, supported: false });
        await expect(fixture.host.open()).resolves.toBe(false);
        expect(createMediaPeer).not.toHaveBeenCalled();
        expect(embedded.createMediaPeer).not.toHaveBeenCalled();
        expect(mediaSession.setActionHandler).not.toHaveBeenCalled();
        expect(embedded.mediaSession.setActionHandler).not.toHaveBeenCalled();

        fixture.listeners.get('_willDispose')!();
        const restorePreference = { ...preference, hidden: false };

        expect(fixture.post).toHaveBeenLastCalledWith(restorePreference, MEET_ORIGIN);
        embedded.receive(restorePreference, origin);
        expect(embedded.buttonIds()).toEqual(originalButtonIds);
        expect(fixture.host.destroyed).toBe(true);
        expect(parentPost).toHaveBeenCalledExactlyOnceWith({ channel: BRIDGE_CHANNEL, protocol: 1, type: 'available' }, '*');
    });

    it('never sends conference messages to a wildcard target', () => {
        const target = makeFrame().contentWindow!;
        const post = vi.spyOn(target, 'postMessage').mockImplementation(() => undefined);
        const connection = 'test-connection';
        const discovery = { connection, status: JOINED, type: 'available' as const };

        sendIframeMessage(target, '*', { connection, labels: {}, lang: 'en', status: JOINED, type: 'status' });
        sendIframeMessage(target, '*', { connection, type: 'request-open' });
        sendIframeMessage(target, '*', discovery);

        expect(post).toHaveBeenCalledExactlyOnceWith({ channel: BRIDGE_CHANNEL, protocol: 1, type: 'available' }, '*');
    });

    it('authenticates origin, frame source and connection before accepting any status', async () => {
        const fixture = makeHost();
        const sibling = makeFrame();
        const status = { lang: 'en', labels: {}, status: JOINED, type: 'status' };

        expect(fixture.post).toHaveBeenCalledWith(expect.objectContaining({
            connection: fixture.connection, type: 'hello'
        }), MEET_ORIGIN);
        expect(fixture.connection).toEqual(expect.any(String));

        fixture.receive(status, 'https://meet.example.test');
        expect(fixture.host.getState().connected).toBe(false);
        fixture.receive(status, MEET_ORIGIN, sibling.contentWindow!);
        expect(fixture.host.getState().connected).toBe(false);
        fixture.receive({ ...status, connection: 'old-connection' });
        expect(fixture.host.getState().connected).toBe(false);
        expect(fixture.mediaSession.setActionHandler).not.toHaveBeenCalled();
        await expect(fixture.host.open()).resolves.toBe(false);

        fixture.receive(status);
        expect(fixture.host.getState()).toMatchObject({ connected: true, ready: true });

        fixture.receive({ type: 'request-open' }, 'https://meet.example.test');
        fixture.receive({ type: 'request-open' }, MEET_ORIGIN, sibling.contentWindow!);
        fixture.receive({ connection: 'old-connection', type: 'request-open' });
        expect(fixture.requestWindow).not.toHaveBeenCalled();
        fixture.receive({ type: 'request-open' });
        expect(fixture.requestWindow).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(fixture.host.getState().open).toBe(true));
    });

    it('uses the top-level Media Session only for a joined and enabled iframe', () => {
        const fixture = makeHost();

        fixture.status({ joined: false });
        expect(fixture.host.getState().ready).toBe(false);
        fixture.status({ autoOpen: false });
        expect(fixture.host.getState().ready).toBe(true);
        expect(fixture.mediaSession.setActionHandler).not.toHaveBeenCalled();

        fixture.status({ audioActive: false, captureActive: false });
        expect(fixture.mediaSession.setActionHandler).toHaveBeenCalledExactlyOnceWith(SESSION_EVENT, expect.any(Function));
        fixture.status();
        expect(fixture.mediaSession.setActionHandler).toHaveBeenCalledTimes(2);
        expect(fixture.mediaSession.setMicrophoneActive).toHaveBeenLastCalledWith(true);
        expect(fixture.mediaSession.setCameraActive).toHaveBeenLastCalledWith(false);

        const child = fixture.frame.contentWindow as unknown as JitsiHostWindow;
        const nestedFrame = makeFrame(child.document);
        const nestedMediaSession = makeMediaSession();
        const post = vi.spyOn(nestedFrame.contentWindow!, 'postMessage').mockImplementation(() => undefined);

        override(child, 'documentPictureInPicture', { requestWindow: fixture.requestWindow });
        override(child, 'RTCPeerConnection', window.RTCPeerConnection);
        override(child.navigator, 'mediaSession', nestedMediaSession);

        const nested = new IframePiPHost(child, nestedFrame, { getIFrame: () => nestedFrame });

        cleanups.push(() => nested.destroy());
        expect(nested.getState().supported).toBe(false);
        expect(post).not.toHaveBeenCalled();
        expect(nestedMediaSession.setActionHandler).not.toHaveBeenCalled();

        fixture.status({ autoOpen: false });
        expect(fixture.mediaSession.getHandler()).toBeUndefined();
        expect(fixture.mediaSession.setActionHandler).toHaveBeenLastCalledWith(SESSION_EVENT, null);
    });

    it('opens synchronously from contentoccluded and closes on return without suppressing Auto PiP', async () => {
        const fixture = makeHost();

        fixture.status();
        setVisibility('hidden');
        fixture.mediaSession.getHandler()!({ enterPictureInPictureReason: 'contentoccluded' });

        expect(fixture.requestWindow).toHaveBeenCalledExactlyOnceWith({
            height: 480, preferInitialWindowPlacement: true, width: 240
        });
        expect(fixture.host.getState().autoPiP.eventReceived).toBe(true);
        await vi.waitFor(() => expect(fixture.host.getState()).toMatchObject({ automatic: true, open: true }));

        const windowId = fixture.post.mock.calls.find(([ message ]) => message.type === 'opened')?.[0].windowId;

        fixture.receive({
            snapshot: {
                audioMuted: false,
                featured: { hasVideo: false, id: 'alice', local: false, name: 'Alice' },
                participantCounts: { conference: 2, lobby: 1 },
                participants: [ { hasVideo: false, id: 'me', local: true, name: 'Me', slot: 1 } ],
                videoMuted: true
            },
            type: 'snapshot',
            windowId
        });
        expect(fixture.pip.document.title).toBe('Embedded PiP');
        expect(fixture.pip.document.querySelector('.jmp-screen-share-label')?.textContent).toBe('Alice');
        expect(fixture.pip.document.querySelector('.jmp-grid .jmp-tile.is-local')?.textContent).toContain('Me');

        setVisibility('visible');
        expect(fixture.pip.close).toHaveBeenCalledOnce();
        expect(fixture.closePeer).toHaveBeenCalledOnce();
        expect(fixture.host.getState()).toMatchObject({
            autoPiP: { handlerRegistered: true, suppressedByUser: false }, automatic: false, open: false
        });
    });

    it.each([
        { name: 'no validator', allowParentAvatarUrl: undefined, expectedAvatars: [] },
        {
            name: 'a validator for one avatar',
            allowParentAvatarUrl: (url: URL) => url.pathname === '/avatars/approved.webp',
            expectedAvatars: [ '/avatars/approved.webp' ]
        },
        {
            name: 'a failing validator',
            allowParentAvatarUrl: () => { throw new Error('Invalid avatar'); },
            expectedAvatars: []
        }
    ])('restricts avatar requests to the parent origin with $name', async ({ allowParentAvatarUrl, expectedAvatars }) => {
        const fixture = makeHost(api => new IframePiPHost(
            window as unknown as JitsiHostWindow, api.getIFrame(), api, { allowParentAvatarUrl }
        ));

        fixture.status();
        await expect(fixture.host.open()).resolves.toBe(true);

        const windowId = fixture.post.mock.calls.find(([ message ]) => message.type === 'opened')?.[0].windowId;
        const createElement = vi.spyOn(fixture.pip.document, 'createElement');
        const origin = window.location.origin;

        fixture.receive({
            snapshot: {
                audioMuted: false,
                featured: {
                    avatarURL: origin + '/avatars/approved.webp', hasVideo: false, id: 'alice', local: false, name: 'Alice'
                },
                participantCounts: { conference: 2, lobby: 0 },
                participants: [ {
                    avatarURL: origin + '/other', hasVideo: false, id: 'bob', local: false, name: 'Bob', slot: 1
                } ],
                videoMuted: true
            },
            type: 'snapshot',
            windowId
        });

        const avatars = createElement.mock.results.map(result => result.value)
            .filter(element => element.tagName === 'IMG')
            .map(element => element.getAttribute('src'));

        expect(avatars).toEqual(expectedAvatars.map(path => origin + path));
    });

    it('suppresses only automatic opening after dismissal and clears session resources on conference leave', async () => {
        const fixture = makeHost();

        fixture.status();
        setVisibility('hidden');
        const automaticHandler = fixture.mediaSession.getHandler()!;

        automaticHandler({ reason: 'contentoccluded' });
        await vi.waitFor(() => expect(fixture.host.getState().open).toBe(true));
        fixture.pip.dismiss();
        await vi.waitFor(() => expect(fixture.host.getState().autoPiP.suppressedByUser).toBe(true));
        expect(fixture.mediaSession.getHandler()).toBeUndefined();

        automaticHandler({ reason: 'contentoccluded' });
        expect(fixture.requestWindow).toHaveBeenCalledOnce();

        const manual = makePiPWindow();

        fixture.requestWindow.mockResolvedValueOnce(manual.window);
        const pending = fixture.host.open();

        expect(fixture.requestWindow).toHaveBeenCalledTimes(2);
        await expect(pending).resolves.toBe(true);
        setVisibility('visible');
        expect(fixture.host.getState()).toMatchObject({ automatic: false, open: true });

        fixture.listeners.get('videoConferenceLeft')!();
        expect(manual.close).toHaveBeenCalledOnce();
        expect(fixture.closePeer).toHaveBeenCalledTimes(2);
        expect(fixture.host.getState()).toMatchObject({ autoPiP: { suppressedByUser: false }, open: false, ready: false });
        fixture.status();
        expect(fixture.mediaSession.getHandler()).toBeDefined();

        fixture.host.destroy();
        fixture.status();
        expect(fixture.host.getState()).toMatchObject({ connected: false, ready: false });
        expect(fixture.mediaSession.getHandler()).toBeUndefined();
        expect(fixture.listeners.size).toBe(0);
    });

    it('cancels a pending window if the conference ends before the browser finishes opening it', async () => {
        const fixture = makeHost();
        let resolveWindow!: (value: Window) => void;

        fixture.requestWindow.mockReturnValueOnce(new Promise(resolve => {
            resolveWindow = resolve;
        }));
        fixture.status();

        const opening = fixture.host.open();

        fixture.listeners.get('readyToClose')!();
        resolveWindow(fixture.pip.window);

        await expect(opening).resolves.toBe(false);
        expect(fixture.pip.close).toHaveBeenCalledOnce();
        expect(fixture.host.getState()).toMatchObject({ open: false, ready: false });
        expect(fixture.post.mock.calls.some(([ message ]) => message.type === 'opened')).toBe(false);
    });

    it('releases the adapter when the IFrame SDK disposes the meeting', async () => {
        const fixture = makeHost();

        fixture.status();
        await expect(fixture.host.open()).resolves.toBe(true);
        fixture.listeners.get('_willDispose')!();

        expect(fixture.host.destroyed).toBe(true);
        expect(fixture.pip.close).toHaveBeenCalledOnce();
        expect(fixture.closePeer).toHaveBeenCalledOnce();
        expect(fixture.mediaSession.getHandler()).toBeUndefined();
        expect(fixture.listeners.size).toBe(0);
    });

    it('keeps the Video PiP fallback when no trusted parent negotiates the iframe bridge', async () => {
        const frame = makeFrame();
        const child = frame.contentWindow as unknown as JitsiHostWindow;
        const parentPost = vi.spyOn(child.parent, 'postMessage').mockImplementation(() => undefined);
        const childMediaSession = makeMediaSession();
        const requestVideoPiP = vi.fn().mockResolvedValue({});
        const requestDocumentPiP = vi.fn().mockResolvedValue(makePiPWindow().window);
        const trustedParent = 'https://app.example.test';
        const plugin = new JitsiMeetPiPPlugin(child, { ...DEFAULT_CONFIG, allowedParentOrigins: [ trustedParent ] });

        override(child, 'RTCPeerConnection', class {});
        override(child, 'documentPictureInPicture', { requestWindow: requestDocumentPiP });
        override(child.navigator, 'mediaSession', childMediaSession);
        override(child.HTMLVideoElement.prototype, 'requestPictureInPicture', requestVideoPiP);
        override(child.document, 'pictureInPictureEnabled', true);
        override(child, 'APP', {
            API: {}, conference: { isJoined: () => true }, store: { getState: () => ({}), subscribe: () => () => {} }
        });
        vi.spyOn(child.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        vi.spyOn(child.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
        cleanups.push(() => plugin.destroy());

        plugin.start();
        sendMessage(child, child.parent, `${trustedParent}:8443`, { connection: 'untrusted', type: 'hello' });

        const video = child.document.querySelector('video')!;

        override(video, 'readyState', 1);
        expect(parentPost).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'available' }), trustedParent);
        expect(childMediaSession.setActionHandler).not.toHaveBeenCalled();
        expect(plugin.getState().mode).toBe('video');
        await expect(plugin.open()).resolves.toBe(true);
        expect(requestVideoPiP).toHaveBeenCalledOnce();
        expect(requestDocumentPiP).not.toHaveBeenCalled();
    });
});
