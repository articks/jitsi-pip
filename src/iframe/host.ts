import { normalizeConfig } from '../config';
import { DocumentPiPView } from '../document-pip-view';
import type { BrowserPiPConfig, JitsiHostWindow, JitsiTrack } from '../types';

import { EmbedMediaReceiver } from './media';
import {
    avatarUrlForEmbed,
    exactWebOrigin,
    readIframeMessage,
    sendIframeMessage
} from './protocol';
import type { IframeControl, IframeMessage, IframeSnapshot, IframeStatus, IframeTile } from './protocol';

export interface IFrameSdkApi {
    addListener?(event: string, handler: () => void): unknown;
    getIFrame(): HTMLIFrameElement;
    removeListener?(event: string, handler: () => void): unknown;
}

export interface IframePiPAttachOptions {
    allowParentAvatarUrl?: (url: URL) => boolean;
    showToolbarButton?: boolean;
}

interface AutoPiPDetails {
    enterPictureInPictureReason?: string;
    reason?: string;
}

interface HostMediaSession {
    setActionHandler(action: string, handler: ((details?: AutoPiPDetails) => void) | null): void;
    setCameraActive?(active: boolean): void;
    setMicrophoneActive?(active: boolean): void;
}

interface PendingWindow {
    automatic: boolean;
    id: string;
}

interface RelayTrack {
    native: MediaStreamTrack;
    onChange: () => void;
    viewTrack: JitsiTrack;
}

interface OpenWindow extends PendingWindow {
    receiver: EmbedMediaReceiver;
    tracks: Map<number, RelayTrack>;
    view: DocumentPiPView;
    window: Window;
}

export interface IframePiPHostState {
    autoPiP: {
        captureActive: boolean;
        eventReceived: boolean;
        handlerRegistered: boolean;
        protocolEligible: boolean;
        suppressedByUser: boolean;
    };
    automatic: boolean;
    connected: boolean;
    lastError?: string;
    open: boolean;
    ready: boolean;
    supported: boolean;
}

type ToFrame = Extract<IframeMessage, { connection: string; }>;
type WithoutConnection<T> = T extends unknown ? Omit<T, 'connection'> : never;
type ToCurrentFrame = WithoutConnection<ToFrame>;

const SESSION_EVENT = 'enterpictureinpicture';
const CLOSE_EVENTS = [ 'videoConferenceLeft', 'readyToClose' ] as const;
const sessionOwners = new WeakMap<Window, IframePiPHost>();

/**
 * Runs on the top-level page. The SDK supplies the one frame that may control
 * this window. Only this page registers browser Auto PiP for the embed.
 */
export class IframePiPHost {
    private active?: OpenWindow;
    private autoEventReceived = false;
    private autoSuppressed = false;
    private config: BrowserPiPConfig = normalizeConfig();
    private connection?: string;
    private dismissTimer?: number;
    private disposed = false;
    private lang = '';
    private lastError?: string;
    private mediaSession?: HostMediaSession;
    private opening?: PendingWindow;
    private snapshot?: IframeSnapshot;
    private status?: IframeStatus;
    private readonly hideToolbarButton: boolean;
    private readonly allowParentAvatarUrl?: (url: URL) => boolean;
    private readonly origin?: string;
    private readonly supported: boolean;

    constructor(
            private readonly host: JitsiHostWindow,
            private readonly frame: HTMLIFrameElement,
            private readonly api: IFrameSdkApi,
            options?: IframePiPAttachOptions
    ) {
        this.hideToolbarButton = options?.showToolbarButton === false;
        if (typeof options?.allowParentAvatarUrl === 'function') {
            this.allowParentAvatarUrl = options.allowParentAvatarUrl;
        }
        this.origin = getFrameOrigin(frame);
        this.supported = Boolean(this.origin && host.top === host
            && typeof host.documentPictureInPicture?.requestWindow === 'function'
            && typeof host.RTCPeerConnection === 'function'
            && typeof host.crypto?.randomUUID === 'function');

        if (!this.supported && !(this.origin && host.top === host && this.hideToolbarButton)) {
            return;
        }

        host.addEventListener('message', this.onMessage);
        host.addEventListener('pagehide', this.disconnect);
        host.addEventListener('pageshow', this.onPageShow);
        frame.addEventListener('load', this.connect);
        if (this.supported) {
            host.document.addEventListener('visibilitychange', this.onVisibilityChange);
            for (const event of CLOSE_EVENTS) {
                api.addListener?.(event, this.onConferenceLeft);
            }
        }
        api.addListener?.('_willDispose', this.onSdkDispose);
        this.connect();
    }

    get destroyed(): boolean {
        return this.disposed;
    }

    getState(): IframePiPHostState {
        return {
            autoPiP: {
                captureActive: this.status?.captureActive ?? false,
                eventReceived: this.autoEventReceived,
                handlerRegistered: Boolean(this.mediaSession),
                protocolEligible: /^(https:|file:)$/u.test(this.host.location.protocol),
                suppressedByUser: this.autoSuppressed
            },
            automatic: this.active?.automatic ?? false,
            connected: Boolean(this.status),
            lastError: this.lastError,
            open: Boolean(this.active && !this.active.window.closed),
            ready: this.isReady(),
            supported: this.supported
        };
    }

    open(): Promise<boolean> {
        return this.openWindow(false);
    }

    close(): void {
        const opening = this.opening;
        const active = this.active;

        this.opening = undefined;
        this.active = undefined;
        this.snapshot = undefined;

        if (opening) {
            this.send({ error: this.lastError ?? 'PiP request cancelled', type: 'open-failed' });
        }
        if (active) {
            active.view.destroy();
            for (const track of active.tracks.values()) {
                this.removeTrackListeners(track);
            }
            active.receiver.close();
            if (!active.window.closed) {
                active.window.close();
            }
            this.send({ type: 'closed', windowId: active.id });
        }
    }

    destroy(): void {
        if (this.disposed) {
            return;
        }
        this.disconnect();
        this.disposed = true;
        this.host.removeEventListener('message', this.onMessage);
        this.host.removeEventListener('pagehide', this.disconnect);
        this.host.removeEventListener('pageshow', this.onPageShow);
        this.frame.removeEventListener('load', this.connect);
        if (this.supported) {
            this.host.document.removeEventListener('visibilitychange', this.onVisibilityChange);
            for (const event of CLOSE_EVENTS) {
                this.api.removeListener?.(event, this.onConferenceLeft);
            }
        }
        this.api.removeListener?.('_willDispose', this.onSdkDispose);
    }

    private isReady(): boolean {
        return Boolean(this.status?.joined && this.supported && !this.disposed && this.frame.isConnected);
    }

    private readonly connect = (): void => {
        if (!this.supported) {
            this.sendToolbarPreference(true);
            return;
        }
        this.resetConnection();
        this.connection = this.host.crypto.randomUUID();
        this.sendHello();
    };

    private sendHello(): void {
        this.send(this.hideToolbarButton ? { showToolbarButton: false, type: 'hello' } : { type: 'hello' });
    }

    private sendToolbarPreference(hidden: boolean): void {
        const target = this.frame.contentWindow;

        if (this.hideToolbarButton && target && this.origin && this.frame.isConnected && this.host.top === this.host) {
            sendIframeMessage(target, this.origin, { hidden, type: 'toolbar-preference' });
        }
    }

    private readonly disconnect = (): void => {
        if (!this.supported) {
            this.sendToolbarPreference(false);
            return;
        }
        this.resetConnection();
        this.send({ type: 'detach' });
        this.connection = undefined;
    };

    private readonly onPageShow = (event: PageTransitionEvent): void => {
        if (event.persisted) {
            this.connect();
        }
    };

    private resetConnection(): void {
        this.close();
        this.clearDismissalTimer();
        this.status = undefined;
        this.autoSuppressed = false;
        this.autoEventReceived = false;
        this.lastError = undefined;
        this.releaseMediaSession();
    }

    private readonly onConferenceLeft = (): void => {
        this.close();
        this.clearDismissalTimer();
        if (this.status) {
            this.status = { ...this.status, audioActive: false, captureActive: false, joined: false, videoActive: false };
        }
        this.autoSuppressed = false;
        this.autoEventReceived = false;
        this.releaseMediaSession();
    };

    private readonly onSdkDispose = (): void => this.destroy();

    private readonly onMessage = (event: MessageEvent): void => {
        if (event.origin !== this.origin || !this.frame.isConnected || event.source !== this.frame.contentWindow) {
            return;
        }

        const message = readIframeMessage(event.data);

        if (message?.type === 'available') {
            if (this.supported) {
                this.sendHello();
            } else {
                this.sendToolbarPreference(true);
            }
            return;
        }
        if (!message || message.type === 'toolbar-preference' || message.connection !== this.connection) {
            return;
        }

        const active = this.active;

        switch (message.type) {
        case 'detach':
            this.resetConnection();
            break;
        case 'status': {
            const previous = this.status;

            if (!previous) {
                this.config = normalizeConfig(message.labels);
                this.lang = message.lang;
            }

            this.status = message.status;
            if (!this.status.joined) {
                this.onConferenceLeft();
            } else {
                this.syncMediaSession(previous);
            }
            break;
        }
        case 'request-open':
            if (active && !active.window.closed) {
                this.send({ automatic: active.automatic, type: 'opened', windowId: active.id });
                break;
            }
            void this.open().then(opened => {
                if (!opened && message.connection === this.connection && !this.opening) {
                    this.send({ error: this.lastError ?? 'PiP unavailable', type: 'open-failed' });
                }
            });
            break;
        case 'request-close':
            this.close();
            break;
        case 'signal':
            if (active?.id === message.windowId) {
                active.receiver.handleSignal(message.signal);
            }
            break;
        case 'snapshot':
            if (active?.id === message.windowId) {
                this.snapshot = message.snapshot;
                this.render(active);
            }
            break;
        case 'media-error':
            if (active?.id === message.windowId) {
                this.failMedia(active.id, message.error);
            }
            break;
        }
    };

    private readonly onVisibilityChange = (): void => {
        if (this.host.document.visibilityState === 'visible') {
            this.clearDismissalTimer();
            if (this.status?.closeAutoOnReturn && (this.active?.automatic || this.opening?.automatic)) {
                this.close();
            }
        } else {
            this.autoEventReceived = false;
        }
    };

    private readonly onAutoPiP = (details?: AutoPiPDetails): void => {
        const reason = details?.enterPictureInPictureReason ?? details?.reason;
        const automatic = reason === 'contentoccluded' || (!reason && this.host.document.visibilityState === 'hidden');

        if (automatic) {
            this.autoEventReceived = true;
        }
        void this.openWindow(automatic);
    };

    private syncMediaSession(previous?: IframeStatus): void {
        const status = this.status;

        if (!this.isReady() || !status?.autoOpen || this.autoSuppressed) {
            this.releaseMediaSession();
            return;
        }

        const mediaSession = this.host.navigator.mediaSession as HostMediaSession | undefined;
        const owner = sessionOwners.get(this.host);

        if (!mediaSession?.setActionHandler || (owner && owner !== this)) {
            return;
        }

        try {
            if (!this.mediaSession || (!previous?.captureActive && status.captureActive)) {
                mediaSession.setActionHandler(SESSION_EVENT, this.onAutoPiP);
                this.mediaSession = mediaSession;
                sessionOwners.set(this.host, this);
            }
        } catch {
            // Some browsers expose Media Session without Auto PiP.
            return;
        }

        this.setCaptureIndicators(status.audioActive, status.videoActive);
    }

    private releaseMediaSession(): void {
        if (sessionOwners.get(this.host) === this) {
            this.setCaptureIndicators(false, false);
            try {
                this.mediaSession?.setActionHandler(SESSION_EVENT, null);
            } catch {
                // The browser may have stopped Media Session already.
            }
            sessionOwners.delete(this.host);
        }
        this.mediaSession = undefined;
    }

    private setCaptureIndicators(audioActive: boolean, videoActive: boolean): void {
        try {
            this.mediaSession?.setMicrophoneActive?.(audioActive);
            this.mediaSession?.setCameraActive?.(videoActive);
        } catch {
            // These conferencing-specific Media Session methods are optional.
        }
    }

    private openWindow(automatic: boolean): Promise<boolean> {
        const controller = this.host.documentPictureInPicture;

        if (!this.isReady() || !controller || (automatic && (!this.status?.autoOpen || this.autoSuppressed))) {
            return Promise.resolve(false);
        }
        if (this.active && !this.active.window.closed) {
            return Promise.resolve(true);
        }
        if (this.opening) {
            return Promise.resolve(false);
        }
        if (this.active) {
            this.close();
        }

        const opening = { automatic, id: this.host.crypto.randomUUID() };

        this.lastError = undefined;
        this.opening = opening;

        const fail = (error: unknown) => {
            if (this.opening === opening || this.active?.id === opening.id) {
                this.lastError = describeError(error);
                this.close();
            }
            return false;
        };

        try {
            // The browser click or Media Session activation must be used here,
            // before waiting for signaling or video from the meeting iframe.
            return controller.requestWindow({ height: 480, preferInitialWindowPlacement: true, width: 240 })
                .then(pipWindow => {
                    if (this.opening !== opening || !this.isReady() || pipWindow.closed) {
                        if (!pipWindow.closed) {
                            pipWindow.close();
                        }
                        return fail('PiP request cancelled');
                    }

                    try {
                        this.initializeWindow(opening, pipWindow);
                        return true;
                    } catch (error) {
                        pipWindow.close();
                        return fail(error);
                    }
                })
                .catch(fail);
        } catch (error) {
            return Promise.resolve(fail(error));
        }
    }

    private initializeWindow(opening: PendingWindow, pipWindow: Window): void {
        const { id } = opening;
        const peer = new this.host.RTCPeerConnection({ iceServers: [] });
        const receiver = new EmbedMediaReceiver(
            peer,
            signal => this.send({ signal, type: 'signal', windowId: id }),
            (slot, track) => this.receiveTrack(id, slot, track),
            error => this.failMedia(id, error)
        );
        const document = pipWindow.document;
        let view: DocumentPiPView;

        try {
            document.documentElement.lang = this.lang || this.host.document.documentElement.lang;
            view = new DocumentPiPView(document, this.config, {
                hangup: () => {
                    this.sendControl(id, 'hangup');
                    this.close();
                },
                returnToConference: () => {
                    try {
                        this.host.focus();
                    } catch {
                        // The browser may deny focusing the opener.
                    }
                    this.close();
                },
                toggleAudio: () => this.sendControl(id, 'toggleAudio'),
                toggleVideo: () => this.sendControl(id, 'toggleVideo')
            }, (message, error) => this.host.console.warn('[JitsiBrowserPiPEmbed]', message, error), true);
        } catch (error) {
            receiver.close();
            throw error;
        }

        const active = { ...opening, receiver, tracks: new Map<number, RelayTrack>(), view, window: pipWindow };
        const connection = this.connection;

        this.active = active;
        this.opening = undefined;

        pipWindow.addEventListener('pagehide', () => {
            if (this.active === active) {
                this.close();
                // Chromium can close an automatic window before visibilitychange
                // reaches the opener. Only suppress a dismissal while still hidden.
                if (active.automatic) {
                    this.clearDismissalTimer();
                    this.dismissTimer = this.host.setTimeout(() => {
                        this.dismissTimer = undefined;
                        if (this.connection === connection && this.isReady() && !this.active
                                && this.host.document.visibilityState === 'hidden') {
                            this.autoSuppressed = true;
                            this.releaseMediaSession();
                        }
                    }, 0);
                }
            }
        }, { once: true });

        this.render(active);
        this.send({ automatic: opening.automatic, type: 'opened', windowId: id });
    }

    private clearDismissalTimer(): void {
        if (this.dismissTimer !== undefined) {
            this.host.clearTimeout(this.dismissTimer);
            this.dismissTimer = undefined;
        }
    }

    private receiveTrack(windowId: string, slot: number, native: MediaStreamTrack): void {
        const active = this.active;

        if (active?.id !== windowId) {
            return;
        }

        const previous = active.tracks.get(slot);

        if (previous) {
            this.removeTrackListeners(previous);
        }

        const stream = new this.host.MediaStream([ native ]);
        const onChange = () => this.render(active);
        const viewTrack: JitsiTrack = {
            attach: element => { element.srcObject = stream; },
            detach: element => { element.srcObject = null; }
        };

        for (const event of [ 'mute', 'unmute', 'ended' ]) {
            native.addEventListener(event, onChange);
        }
        active.tracks.set(slot, { native, onChange, viewTrack });
        this.render(active);
    }

    private removeTrackListeners({ native, onChange }: RelayTrack): void {
        for (const event of [ 'mute', 'unmute', 'ended' ]) {
            native.removeEventListener(event, onChange);
        }
    }

    private canLoadParentAvatar(avatarURL: string): boolean {
        try {
            return this.allowParentAvatarUrl?.(new URL(avatarURL)) === true;
        } catch {
            return false;
        }
    }

    private render(active: OpenWindow): void {
        const snapshot = this.snapshot;
        const trackFor = (slot: number, hasVideo: boolean) => {
            const relay = active.tracks.get(slot);

            return hasVideo && relay && !relay.native.muted && relay.native.readyState === 'live'
                ? relay.viewTrack : undefined;
        };
        const renderTile = (tile: IframeTile, slot: number) => {
            let avatarURL = avatarUrlForEmbed(tile.avatarURL);
            const hostOrigin = this.host.location.origin;

            if (avatarURL && this.origin !== hostOrigin && avatarURL.startsWith(`${hostOrigin}/`)
                && !this.canLoadParentAvatar(avatarURL)) {
                avatarURL = undefined;
            }

            return {
                participant: {
                    avatarURL,
                    id: tile.id,
                    local: tile.local,
                    name: tile.name
                },
                track: trackFor(slot, tile.hasVideo)
            };
        };

        active.view.update({
            audioMuted: snapshot?.audioMuted ?? true,
            featuredParticipant: snapshot?.featured && renderTile(snapshot.featured, 0),
            participantCounts: snapshot?.participantCounts ?? { conference: 0, lobby: 0 },
            participants: snapshot?.participants.map(tile => renderTile(tile, tile.slot)) ?? [],
            screenShare: snapshot?.screenShare && {
                ...snapshot.screenShare,
                track: trackFor(0, snapshot.screenShare.hasVideo)
            },
            videoMuted: snapshot?.videoMuted ?? true
        });
    }

    private failMedia(windowId: string, error: unknown): void {
        if (this.active?.id === windowId) {
            this.lastError = describeError(error);
            this.host.console.warn('[JitsiBrowserPiPEmbed] PiP media connection failed', error);
            this.close();
        }
    }

    private sendControl(windowId: string, action: IframeControl): void {
        this.send({ action, type: 'control', windowId });
    }

    private send(message: ToCurrentFrame): void {
        const target = this.frame.contentWindow;

        if (target && this.origin && this.connection) {
            sendIframeMessage(target, this.origin, { ...message, connection: this.connection });
        }
    }
}

function getFrameOrigin(frame: HTMLIFrameElement): string | undefined {
    try {
        return exactWebOrigin(new URL(frame.src).origin);
    } catch {
        return undefined;
    }
}

function describeError(error: unknown): string {
    return String(error).slice(0, 1024);
}
