import { BUTTON_ID, reconcileToolbarButtons, syncToolbarButtonInConfig } from './config';
import type { ToolbarButtonConfig } from './config';
import { DocumentPiPView } from './document-pip-view';
import type { DocumentPiPViewState } from './document-pip-view';
import { IframePiPClient } from './iframe/client';
import type { IframeStatus } from './iframe/protocol';
import {
    participantInitials,
    participantName,
    selectActiveParticipantWithTrack,
    selectParticipantCounts,
    selectParticipantsWithTracks,
    selectScreenShare
} from './participants';
import type {
    BrowserPiPConfig,
    JitsiApi,
    JitsiBrowserPiPPublicApi,
    JitsiCustomToolbarButton,
    JitsiHostWindow,
    JitsiParticipant,
    JitsiStore,
    JitsiTrack,
    ParticipantCounts,
    PiPMode,
    PiPState,
    SelectedParticipant,
    SelectedScreenShare
} from './types';
import { PLUGIN_VERSION } from './version';

export { PLUGIN_VERSION } from './version';

export function isAutoPiPProtocolEligible(protocol: string): boolean {
    return protocol === 'https:' || protocol === 'file:';
}

type ToolbarNotify = (key: string, preventExecution?: boolean) => unknown;

interface MediaSessionPiPActionDetails {
    action?: string;
    enterPictureInPictureReason?: string;
    reason?: string;
}

type MediaSessionHandler = (details?: MediaSessionPiPActionDetails) => void;

type PiPMediaSession = MediaSession & {
    setActionHandler: (action: string, handler: MediaSessionHandler | null) => void;
    setCameraActive?: (active: boolean) => void;
    setMicrophoneActive?: (active: boolean) => void;
};

const CONNECT_TIMEOUT_MS = 30_000;
const CONNECT_RETRY_MS = 50;

export class JitsiMeetPiPPlugin {
    private api?: JitsiApi;
    private apiHadOwnNotify = false;
    private apiOriginalNotify?: ToolbarNotify;
    private automatic = false;
    private connectDeadline = 0;
    private connectTimer?: number;
    private destroyed = false;
    private documentView?: DocumentPiPView;
    private documentWindow?: Window;
    private featuredParticipant?: SelectedParticipant;
    private fallbackAttachedTrack?: JitsiTrack;
    private fallbackCanvas?: HTMLCanvasElement;
    private fallbackCanvasKey?: string;
    private fallbackCanvasStream?: MediaStream;
    private fallbackVideo?: HTMLVideoElement;
    private autoPiPEventReceived = false;
    private autoPiPHandlerRegistered = false;
    private autoPiPHintShown = false;
    private autoPiPLastError?: string;
    private autoPiPLastReason?: string;
    private autoPiPOpenFailed = false;
    private autoPiPSuppressedByUser = false;
    private closingFallbackProgrammatically = false;
    private hiddenSinceLastAutoPiP = false;
    private iframeBridge?: IframePiPClient;
    private iframeToolbarButtonHidden = false;
    private localCaptureActive = false;
    private mediaSessionActions = new Set<string>();
    private pending = false;
    private pendingAutomatic = false;
    private participantCounts: ParticipantCounts = { conference: 0, lobby: 0 };
    private screenShare?: SelectedScreenShare;
    private selected: SelectedParticipant[] = [];
    private store?: JitsiStore;
    private storeUnsubscribe?: () => void;
    private toolbarSyncing = false;
    private toast?: HTMLDivElement;
    private toastTimer?: number;
    private waitingForBody = false;

    private readonly onBodyReady = () => {
        this.waitingForBody = false;
        this.ensureFallbackVideo();
        this.handleStoreChange();
    };

    private readonly onVisibilityChange = () => {
        if (this.iframeBridge) {
            return;
        }

        if (this.host.document.visibilityState !== 'visible') {
            if (this.config.autoOpen && !this.autoPiPSuppressedByUser) {
                this.hiddenSinceLastAutoPiP = true;
                this.autoPiPEventReceived = false;
                this.autoPiPOpenFailed = false;
            }
            return;
        }

        if (this.config.closeAutoOnReturn && this.automatic) {
            void this.close();
        }

        if (this.config.autoOpen
                && !this.autoPiPSuppressedByUser
                && this.hiddenSinceLastAutoPiP
                && (!this.autoPiPEventReceived || this.autoPiPOpenFailed)
                && !this.autoPiPHintShown
                && !this.getState().open) {
            this.autoPiPHintShown = true;
            this.showMessage(this.autoPiPOpenFailed
                ? 'Chrome отклонил Auto PiP. Проверьте разрешение «Автоматическая картинка в картинке» для сайта.'
                : !isAutoPiPProtocolEligible(this.host.location.protocol)
                    ? 'Chrome Auto PiP не работает по HTTP, даже на 127.0.0.1. Откройте Jitsi по HTTPS; ручной PiP остаётся доступен.'
                    : this.host.isSecureContext !== true
                    ? 'Auto PiP требует защищённый контекст HTTPS или локальный адрес 127.0.0.1/localhost.'
                    : !this.autoPiPHandlerRegistered
                        ? 'Этот браузер не зарегистрировал обработчик Auto PiP. Используйте актуальный desktop Chrome или Edge.'
                        : this.hasActiveLocalCapture()
                            ? 'Chrome не запустил Auto PiP. Разрешите «Автоматическую картинку в картинке» в настройках сайта.'
                            : 'Для Auto PiP сначала включите камеру или микрофон и разрешите доступ браузеру.');
        }

        this.hiddenSinceLastAutoPiP = false;
    };

    constructor(
            private readonly host: JitsiHostWindow,
            private readonly config: BrowserPiPConfig
    ) {}

    start(): void {
        if (this.destroyed || !this.config.enabled) {
            return;
        }

        if (!this.isTopLevel() && this.host.parent === this.host.top
                && this.config.allowedParentOrigins?.length && typeof this.host.RTCPeerConnection === 'function') {
            this.iframeBridge = new IframePiPClient(this.host, this.config, {
                getStatus: () => this.getIframeStatus(),
                getViewState: () => this.getDocumentViewState(),
                runControl: action => {
                    switch (action) {
                    case 'toggleAudio': this.toggleAudio(); break;
                    case 'toggleVideo': this.toggleVideo(); break;
                    case 'hangup': this.hangup(); break;
                    }
                },
                setToolbarButtonHidden: hidden => this.setIframeToolbarButtonHidden(hidden),
                showError: message => this.showMessage(message)
            });
        }

        this.host.document.addEventListener('visibilitychange', this.onVisibilityChange);
        this.installMediaSessionHandlers();
        this.connectDeadline = Date.now() + CONNECT_TIMEOUT_MS;
        this.connectToJitsi();
    }

    getPublicApi(): JitsiBrowserPiPPublicApi {
        return {
            close: () => this.close(),
            destroy: () => this.destroy(),
            getState: () => this.getState(),
            open: () => this.open(),
            version: PLUGIN_VERSION
        };
    }

    open(): Promise<boolean> {
        return this.openInternal(false);
    }

    close(): Promise<void> {
        this.pending = false;
        this.iframeBridge?.close();

        if (this.documentWindow) {
            const pipWindow = this.documentWindow;

            this.cleanupDocumentWindow();

            try {
                pipWindow.close();
            } catch (error) {
                this.log('warn', 'Unable to close Document PiP window', error);
            }
        }

        const documentWithPiP = this.host.document as Document & {
            exitPictureInPicture?: () => Promise<void>;
            pictureInPictureElement?: Element | null;
        };

        if (this.fallbackVideo
                && documentWithPiP.pictureInPictureElement === this.fallbackVideo
                && documentWithPiP.exitPictureInPicture) {
            this.closingFallbackProgrammatically = true;

            return documentWithPiP.exitPictureInPicture()
                .catch(error => this.log('warn', 'Unable to exit Video PiP', error))
                .then(() => {
                    this.automatic = false;
                    this.closingFallbackProgrammatically = false;
                });
        }

        this.automatic = false;

        return Promise.resolve();
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.destroyed = true;
        void this.close();
        this.iframeBridge?.destroy();

        if (this.connectTimer !== undefined) {
            this.host.clearTimeout(this.connectTimer);
            this.connectTimer = undefined;
        }

        this.storeUnsubscribe?.();
        this.storeUnsubscribe = undefined;
        this.store = undefined;

        if (this.api) {
            if (this.apiHadOwnNotify) {
                this.api.notifyToolbarButtonClicked = this.apiOriginalNotify;
            } else {
                delete this.api.notifyToolbarButtonClicked;
            }
        }

        this.host.document.removeEventListener('visibilitychange', this.onVisibilityChange);

        if (this.waitingForBody) {
            this.host.document.removeEventListener('DOMContentLoaded', this.onBodyReady);
            this.waitingForBody = false;
        }

        this.cleanupMediaSessionHandlers();
        this.detachFallbackTrack();
        this.fallbackCanvasStream?.getTracks().forEach(track => track.stop());
        this.fallbackCanvasStream = undefined;
        this.fallbackCanvas = undefined;
        this.fallbackVideo?.remove();
        this.fallbackVideo = undefined;

        if (this.toastTimer !== undefined) {
            this.host.clearTimeout(this.toastTimer);
        }
        this.toast?.remove();
        this.toast = undefined;
        this.participantCounts = { conference: 0, lobby: 0 };
        this.featuredParticipant = undefined;
        this.screenShare = undefined;
        this.selected = [];
    }

    getState(): PiPState {
        const documentWithPiP = this.host.document as Document & {
            pictureInPictureElement?: Element | null;
        };

        return {
            autoPiP: {
                captureActive: this.localCaptureActive,
                eventReceived: this.autoPiPEventReceived,
                handlerRegistered: this.autoPiPHandlerRegistered,
                lastError: this.autoPiPLastError,
                lastReason: this.autoPiPLastReason,
                protocolEligible: isAutoPiPProtocolEligible(this.host.location.protocol),
                ready: this.config.autoOpen
                    && !this.autoPiPSuppressedByUser
                    && this.localCaptureActive
                    && this.autoPiPHandlerRegistered
                    && isAutoPiPProtocolEligible(this.host.location.protocol)
                    && this.host.isSecureContext === true,
                secureContext: this.host.isSecureContext === true,
                suppressedByUser: this.autoPiPSuppressedByUser
            },
            automatic: this.iframeBridge?.automatic || this.automatic,
            destroyed: this.destroyed,
            mode: this.getSupportedMode(),
            open: Boolean(this.iframeBridge?.open || this.documentWindow
                || (this.fallbackVideo && documentWithPiP.pictureInPictureElement === this.fallbackVideo)),
            participantCounts: { ...this.participantCounts },
            participants: this.selected.map(({ participant }) => participant.id),
            pending: this.iframeBridge?.pending || this.pending,
            screenShare: this.screenShare
                ? {
                    id: this.screenShare.id,
                    label: this.screenShare.label,
                    local: this.screenShare.local
                }
                : undefined
        };
    }

    private connectToJitsi(): void {
        if (this.destroyed) {
            return;
        }

        const app = this.host.APP;
        const needsToolbarApi = this.config.showToolbarButton;

        if (needsToolbarApi && !this.api && app?.API) {
            this.installToolbarHandler(app.API);
        }

        if (!this.store && app?.store) {
            this.store = app.store;
            this.storeUnsubscribe = this.store.subscribe(() => this.handleStoreChange());
            // Re-register after Jitsi has initialized its own Media Session integration.
            this.installMediaSessionHandlers();
            this.ensureFallbackVideo();
            this.handleStoreChange();
        }

        if (this.store && (!needsToolbarApi || this.api)) {
            return;
        }

        if (Date.now() >= this.connectDeadline) {
            this.log('error', needsToolbarApi
                ? 'Jitsi APP.store/API were not available within 30 seconds'
                : 'Jitsi APP.store was not available within 30 seconds');
            return;
        }

        this.connectTimer = this.host.setTimeout(() => this.connectToJitsi(), CONNECT_RETRY_MS);
    }

    private installToolbarHandler(api: JitsiApi): void {
        this.api = api;
        this.apiHadOwnNotify = Object.prototype.hasOwnProperty.call(api, 'notifyToolbarButtonClicked');
        this.apiOriginalNotify = api.notifyToolbarButtonClicked;

        const plugin = this;
        const original = this.apiOriginalNotify;

        api.notifyToolbarButtonClicked = function notifyToolbarButtonClicked(key, preventExecution) {
            if (key === BUTTON_ID && !plugin.iframeToolbarButtonHidden) {
                // requestWindow()/requestPictureInPicture() must be invoked in this synchronous click stack.
                void plugin.openInternal(false);
            }

            return original?.call(this, key, preventExecution);
        };
    }

    private installMediaSessionHandlers(): void {
        // A service registered in the player frame can take priority over
        // the top-level Media Session and prevent Chromium from sending Auto PiP.
        if (this.iframeBridge) {
            return;
        }

        const mediaSession = this.host.navigator.mediaSession as PiPMediaSession;

        if (!mediaSession?.setActionHandler) {
            return;
        }

        this.installAutoPiPHandler(mediaSession);

        const handlers: Record<string, MediaSessionHandler> = {
            hangup: () => this.hangup(),
            togglecamera: () => this.toggleVideo(),
            togglemicrophone: () => this.toggleAudio()
        };

        for (const [ action, handler ] of Object.entries(handlers)) {
            try {
                mediaSession.setActionHandler(action, handler);
                this.mediaSessionActions.add(action);
            } catch {
                // Browser supports Media Session, but not this particular conferencing action.
            }
        }
    }

    private installAutoPiPHandler(mediaSession?: PiPMediaSession): void {
        const currentMediaSession = mediaSession
            ?? this.host.navigator.mediaSession as PiPMediaSession;

        if (!currentMediaSession?.setActionHandler) {
            this.autoPiPHandlerRegistered = false;
            this.autoPiPLastError = 'Media Session API недоступен';
            return;
        }

        try {
            currentMediaSession.setActionHandler(
                'enterpictureinpicture',
                details => this.handleMediaSessionPiP(details)
            );
            this.mediaSessionActions.add('enterpictureinpicture');
            this.autoPiPHandlerRegistered = true;
            this.autoPiPLastError = undefined;
        } catch (error) {
            this.autoPiPHandlerRegistered = false;
            this.autoPiPLastError = this.formatError(error);
            this.log('warn', 'Automatic Picture-in-Picture action is unavailable', error);
        }
    }

    private cleanupMediaSessionHandlers(): void {
        if (this.iframeBridge) {
            return;
        }

        const mediaSession = this.host.navigator.mediaSession as PiPMediaSession;

        if (!mediaSession?.setActionHandler) {
            return;
        }

        for (const action of this.mediaSessionActions) {
            try {
                mediaSession.setActionHandler(action, null);
            } catch {
                // Ignore unsupported actions during cleanup.
            }
        }
        this.mediaSessionActions.clear();
        this.autoPiPHandlerRegistered = false;
    }

    private handleMediaSessionPiP(details?: MediaSessionPiPActionDetails): void {
        const reason = details?.enterPictureInPictureReason ?? details?.reason;
        const automatic = reason === 'contentoccluded'
            || (!reason && this.host.document.visibilityState !== 'visible');

        this.autoPiPLastReason = reason ?? 'unspecified';
        this.autoPiPLastError = undefined;

        if (automatic) {
            this.hiddenSinceLastAutoPiP = true;
            this.autoPiPEventReceived = true;
            this.autoPiPOpenFailed = false;
        }

        if (automatic && (!this.config.autoOpen || this.autoPiPSuppressedByUser)) {
            return;
        }

        // A useraction reason comes from Chrome's media controls and should
        // behave like a manually opened window. contentoccluded is Auto PiP.
        void this.openInternal(automatic).then(opened => {
            if (!automatic || opened) {
                return;
            }

            this.autoPiPOpenFailed = true;

            if (this.host.document.visibilityState === 'visible' && !this.autoPiPHintShown) {
                this.autoPiPHintShown = true;
                this.showMessage('Chrome отклонил Auto PiP. Проверьте разрешение «Автоматическая картинка в картинке» для сайта.');
            }
        });
    }

    private openInternal(automatic: boolean): Promise<boolean> {
        if (this.destroyed
                || !this.config.enabled
                || (automatic && (!this.config.autoOpen || this.autoPiPSuppressedByUser))) {
            return Promise.resolve(false);
        }

        if (this.documentWindow && !this.documentWindow.closed) {
            return Promise.resolve(true);
        }

        const documentWithPiP = this.host.document as Document & {
            pictureInPictureElement?: Element | null;
        };

        if (this.fallbackVideo && documentWithPiP.pictureInPictureElement === this.fallbackVideo) {
            return Promise.resolve(true);
        }

        if (this.pending) {
            return Promise.resolve(false);
        }

        if (this.iframeBridge?.connected) {
            return this.iframeBridge.requestOpen();
        }

        const canUseDocumentPiP = this.isTopLevel()
            && typeof this.host.documentPictureInPicture?.requestWindow === 'function';

        if (canUseDocumentPiP) {
            return this.openDocumentPiP(automatic);
        }

        if (this.supportsVideoPiP()) {
            return this.openVideoPiP(automatic);
        }

        if (!automatic) {
            this.showMessage(this.isTopLevel()
                ? 'Этот браузер не поддерживает Picture-in-Picture.'
                : 'Picture-in-Picture недоступен: Jitsi открыт внутри iframe.');
        }

        return Promise.resolve(false);
    }

    private openDocumentPiP(automatic: boolean): Promise<boolean> {
        const controller = this.host.documentPictureInPicture;

        if (!controller) {
            return Promise.resolve(false);
        }

        this.pending = true;
        this.pendingAutomatic = automatic;

        let request: Promise<Window>;

        try {
            // Do not insert an await before this call: it must keep the toolbar click activation.
            request = controller.requestWindow({
                height: 480,
                preferInitialWindowPlacement: true,
                width: 240
            });
        } catch (error) {
            this.pending = false;
            this.handleOpenError(error, automatic);
            return Promise.resolve(false);
        }

        return request.then(pipWindow => {
            this.pending = false;

            if (this.destroyed) {
                pipWindow.close();
                return false;
            }

            this.automatic = this.pendingAutomatic;
            this.documentWindow = pipWindow;
            this.setupDocumentWindow(pipWindow);
            this.documentView?.update(this.getDocumentViewState());

            pipWindow.addEventListener('pagehide', () => {
                if (this.documentWindow === pipWindow) {
                    if (this.automatic) {
                        this.suppressAutoPiPForSession();
                    }
                    this.cleanupDocumentWindow();
                }
            }, { once: true });

            return true;
        }).catch(error => {
            this.pending = false;
            this.handleOpenError(error, automatic);
            return false;
        });
    }

    private openVideoPiP(automatic: boolean): Promise<boolean> {
        this.ensureFallbackVideo();
        const video = this.fallbackVideo as HTMLVideoElement & {
            requestPictureInPicture?: () => Promise<unknown>;
        };

        if (!video?.requestPictureInPicture) {
            return Promise.resolve(false);
        }

        if (video.readyState < 1) {
            if (!automatic) {
                this.showMessage('Видео для Picture-in-Picture ещё подготавливается. Повторите попытку.');
            }
            return Promise.resolve(false);
        }

        this.pending = true;
        this.pendingAutomatic = automatic;

        let request: Promise<unknown>;

        try {
            request = video.requestPictureInPicture();
        } catch (error) {
            this.pending = false;
            this.handleOpenError(error, automatic);
            return Promise.resolve(false);
        }

        return request.then(() => {
            this.pending = false;
            this.automatic = this.pendingAutomatic;
            return true;
        }).catch(error => {
            this.pending = false;
            this.handleOpenError(error, automatic);
            return false;
        });
    }

    private setupDocumentWindow(pipWindow: Window): void {
        const document = pipWindow.document;

        document.documentElement.lang = this.host.document.documentElement.lang || 'ru';
        this.documentView = new DocumentPiPView(document, this.config, {
            hangup: () => this.hangup(),
            returnToConference: () => {
                try {
                    this.host.focus();
                } catch {
                    // Browser may deny focusing the opener.
                }
                void this.close();
            },
            toggleAudio: () => this.toggleAudio(),
            toggleVideo: () => this.toggleVideo()
        }, (message, error) => this.log('warn', message, error));
    }

    private handleStoreChange(): void {
        if (this.destroyed || !this.store) {
            return;
        }

        try {
            const state = this.store.getState();

            this.syncToolbarButtonInStore();
            this.syncMediaSessionCaptureState();
            this.participantCounts = selectParticipantCounts(state);
            this.screenShare = this.config.showScreenShare
                ? selectScreenShare(state, this.config.includeLocalScreenShare, this.config)
                : undefined;
            this.featuredParticipant = this.screenShare
                ? undefined
                : selectActiveParticipantWithTrack(state);
            this.selected = selectParticipantsWithTracks(
                state,
                this.config.maxParticipants,
                this.featuredParticipant ? [ this.featuredParticipant.participant.id ] : []
            );
            this.updateFallbackVideo();
            this.documentView?.update(this.getDocumentViewState());
            this.iframeBridge?.update();
        } catch (error) {
            this.log('warn', 'Unable to process Jitsi state update', error);
        }
    }

    private getLocalCaptureState(): {
        audioActive: boolean;
        captureActive: boolean;
        videoActive: boolean;
    } {
        const tracks = this.store?.getState()['features/base/tracks'];
        let audioActive = false;
        let captureActive = false;
        let videoActive = false;

        if (!Array.isArray(tracks)) {
            return { audioActive, captureActive, videoActive };
        }

        for (const trackState of tracks) {
            const jitsiTrack = trackState.jitsiTrack;

            if (!trackState.local || !jitsiTrack
                    || (trackState.mediaType !== 'audio' && trackState.mediaType !== 'video')) {
                continue;
            }

            const mediaTrack = jitsiTrack.getTrack?.();

            if (mediaTrack?.readyState === 'ended' || (this.iframeBridge
                    && (mediaTrack?.readyState !== 'live'
                        || [ 'desktop', 'screen' ].includes(trackState.videoType ?? jitsiTrack.getVideoType?.() ?? '')))) {
                continue;
            }

            captureActive = true;
            const muted = trackState.muted ?? jitsiTrack.isMuted?.() ?? false;

            if (trackState.mediaType === 'audio') {
                audioActive ||= !muted;
            } else {
                videoActive ||= !muted;
            }
        }

        return { audioActive, captureActive, videoActive };
    }

    private hasActiveLocalCapture(): boolean {
        return this.getLocalCaptureState().captureActive;
    }

    private getIframeStatus(): IframeStatus {
        const joined = Boolean(this.store && this.host.APP?.conference?.isJoined?.());
        const capture = joined ? this.getLocalCaptureState()
            : { audioActive: false, captureActive: false, videoActive: false };

        return {
            ...capture,
            autoOpen: this.config.autoOpen,
            closeAutoOnReturn: this.config.closeAutoOnReturn,
            joined
        };
    }

    private syncMediaSessionCaptureState(): void {
        if (this.iframeBridge) {
            this.localCaptureActive = this.getLocalCaptureState().captureActive;
            return;
        }

        const mediaSession = this.host.navigator.mediaSession as PiPMediaSession;

        if (!mediaSession) {
            return;
        }

        const { audioActive, captureActive, videoActive } = this.getLocalCaptureState();
        const captureStarted = captureActive && !this.localCaptureActive;

        this.localCaptureActive = captureActive;

        // Chrome's reference flow registers enterpictureinpicture after
        // getUserMedia becomes active. Re-arm it on that transition as Jitsi
        // may initialize its own Media Session handlers in the meantime.
        if (captureStarted) {
            this.installAutoPiPHandler(mediaSession);
        }

        try {
            mediaSession.setMicrophoneActive?.(audioActive);
            mediaSession.setCameraActive?.(videoActive);
        } catch (error) {
            this.log('warn', 'Unable to update Media Session capture state', error);
        }
    }

    private getToolbarButtonConfig(): ToolbarButtonConfig {
        return {
            buttonText: this.config.buttonText,
            showToolbarButton: this.config.showToolbarButton && !this.iframeToolbarButtonHidden
        };
    }

    private setIframeToolbarButtonHidden(hidden: boolean): void {
        if (this.destroyed || hidden === this.iframeToolbarButtonHidden) {
            return;
        }

        this.iframeToolbarButtonHidden = hidden;
        const config = this.getToolbarButtonConfig();

        try {
            if (this.host.config) {
                syncToolbarButtonInConfig(this.host.config, config);
            }
            this.syncToolbarButtonInStore(config);
        } catch (error) {
            this.log('warn', 'Unable to update the iframe toolbar button', error);
        }
    }

    /**
     * Jitsi loads config.js asynchronously and can replace window.config after
     * the standalone script has configured its custom button. Reapply the
     * toolbar setting in Redux without changing any other custom buttons.
     */
    private syncToolbarButtonInStore(config = this.getToolbarButtonConfig()): void {
        const store = this.store;

        if (!store?.dispatch || this.toolbarSyncing) {
            return;
        }

        const state = store.getState();
        const currentConfig = state['features/base/config'];
        const currentButtons: JitsiCustomToolbarButton[] = currentConfig
            && typeof currentConfig === 'object'
            && Array.isArray((currentConfig as { customToolbarButtons?: unknown }).customToolbarButtons)
            ? (currentConfig as { customToolbarButtons: JitsiCustomToolbarButton[] }).customToolbarButtons
            : [];

        const customToolbarButtons = reconcileToolbarButtons(currentButtons, config);

        if (customToolbarButtons === currentButtons) {
            return;
        }

        this.toolbarSyncing = true;

        try {
            store.dispatch({
                config: { customToolbarButtons },
                type: 'OVERWRITE_CONFIG'
            });

            if (this.host.config) {
                this.host.config.customToolbarButtons = customToolbarButtons;
            }
        } finally {
            this.toolbarSyncing = false;
        }
    }

    private getDocumentViewState(): DocumentPiPViewState {
        return {
            ...this.getMutedState(),
            featuredParticipant: this.featuredParticipant,
            participantCounts: this.participantCounts,
            participants: this.selected,
            screenShare: this.screenShare
        };
    }

    private cleanupDocumentWindow(): void {
        this.documentView?.destroy();
        this.documentView = undefined;
        this.documentWindow = undefined;
        this.automatic = false;
    }

    private ensureFallbackVideo(): void {
        if (this.fallbackVideo || this.destroyed) {
            return;
        }

        if (!this.host.document.body) {
            if (!this.waitingForBody) {
                this.waitingForBody = true;
                this.host.document.addEventListener('DOMContentLoaded', this.onBodyReady, { once: true });
            }
            return;
        }

        const video = this.host.document.createElement('video');

        video.id = 'jitsi-meet-pip-fallback-video';
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('aria-hidden', 'true');
        Object.assign(video.style, {
            height: '2px',
            left: '-10px',
            opacity: '0.001',
            pointerEvents: 'none',
            position: 'fixed',
            top: '-10px',
            width: '2px'
        });

        video.addEventListener('enterpictureinpicture', () => {
            this.pending = false;
            this.automatic = this.pendingAutomatic;
        });
        video.addEventListener('leavepictureinpicture', () => {
            this.pending = false;
            if (this.automatic && !this.closingFallbackProgrammatically) {
                this.suppressAutoPiPForSession();
            }
            this.automatic = false;
            this.closingFallbackProgrammatically = false;
        });

        this.host.document.body.appendChild(video);
        this.fallbackVideo = video;
        this.ensureFallbackCanvas();
    }

    private ensureFallbackCanvas(): void {
        if (this.fallbackCanvas || !this.fallbackVideo) {
            return;
        }

        const canvas = this.host.document.createElement('canvas');

        canvas.width = 640;
        canvas.height = 360;
        this.fallbackCanvas = canvas;

        if (typeof canvas.captureStream === 'function') {
            try {
                this.fallbackCanvasStream = canvas.captureStream(1);
            } catch (error) {
                this.log('warn', 'Canvas captureStream is unavailable', error);
            }
        }
    }

    private updateFallbackVideo(): void {
        this.ensureFallbackVideo();

        if (!this.fallbackVideo) {
            return;
        }

        const item = this.featuredParticipant
            ?? this.selected.find(({ participant }) => !participant.local)
            ?? this.selected[0];
        const nextTrack = this.screenShare?.track ?? item?.track;

        if (this.fallbackAttachedTrack !== nextTrack) {
            this.detachFallbackTrack();

            if (nextTrack) {
                try {
                    this.fallbackVideo.srcObject = null;
                    nextTrack.attach(this.fallbackVideo);
                    this.fallbackAttachedTrack = nextTrack;
                } catch (error) {
                    this.log('warn', 'Unable to attach fallback video track', error);
                }
            }
        }

        if (!this.fallbackAttachedTrack) {
            const canvasKey = item?.participant
                ? `${item.participant.id}:${participantName(item.participant, this.config.participantLabel)}`
                : 'empty';

            if (this.fallbackCanvasKey !== canvasKey) {
                this.fallbackCanvasKey = canvasKey;
                this.drawFallbackCanvas(item?.participant);
            }
            if (this.fallbackCanvasStream
                    && this.fallbackVideo.srcObject !== this.fallbackCanvasStream) {
                this.fallbackVideo.srcObject = this.fallbackCanvasStream;
            }
        }

        this.playVideo(this.fallbackVideo);
    }

    private detachFallbackTrack(): void {
        if (this.fallbackAttachedTrack && this.fallbackVideo) {
            try {
                this.fallbackAttachedTrack.detach?.(this.fallbackVideo);
            } catch (error) {
                this.log('warn', 'Unable to detach fallback track', error);
            }
        }
        this.fallbackAttachedTrack = undefined;
        if (this.fallbackVideo) {
            this.fallbackVideo.srcObject = null;
        }
    }

    private playVideo(video: HTMLVideoElement): void {
        try {
            const result = video.play();

            if (result && typeof result.catch === 'function') {
                void result.catch(() => undefined);
            }
        } catch {
            // Autoplay may be delayed until the browser considers the media eligible.
        }
    }

    private drawFallbackCanvas(participant?: JitsiParticipant): void {
        const canvas = this.fallbackCanvas;
        const context = canvas?.getContext('2d');

        if (!canvas || !context) {
            return;
        }

        const name = participant
            ? participantName(participant, this.config.participantLabel)
            : this.config.noActiveSpeakerLabel;
        const initials = participant
            ? participantInitials(participant, this.config.participantLabel)
            : '…';

        context.fillStyle = '#111827';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#315d8c';
        context.beginPath();
        context.arc(canvas.width / 2, 145, 76, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = '#ffffff';
        context.font = '700 52px sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(initials, canvas.width / 2, 145);
        context.font = '28px sans-serif';
        context.fillText(name.slice(0, 38), canvas.width / 2, 270);

        const streamTrack = this.fallbackCanvasStream?.getVideoTracks()[0] as MediaStreamTrack & {
            requestFrame?: () => void;
        };

        streamTrack?.requestFrame?.();
    }

    private getMutedState(): { audioMuted: boolean; videoMuted: boolean; } {
        const conference = this.host.APP?.conference;

        return {
            audioMuted: conference?.isLocalAudioMuted?.() ?? false,
            videoMuted: conference?.isLocalVideoMuted?.() ?? false
        };
    }

    private updateControlState(): void {
        if (this.documentView) {
            const { audioMuted, videoMuted } = this.getMutedState();

            this.documentView.updateControls(audioMuted, videoMuted);
        }
        this.iframeBridge?.update();
    }

    private toggleAudio(): void {
        try {
            this.host.APP?.conference?.toggleAudioMuted?.(false);
            this.updateControlState();
        } catch (error) {
            this.log('warn', 'Unable to toggle microphone', error);
        }
    }

    private toggleVideo(): void {
        try {
            this.host.APP?.conference?.toggleVideoMuted?.(false, true);
            this.updateControlState();
        } catch (error) {
            this.log('warn', 'Unable to toggle camera', error);
        }
    }

    private hangup(): void {
        try {
            this.host.APP?.conference?.hangup?.(false);
        } catch (error) {
            this.log('warn', 'Unable to hang up', error);
        }
        void this.close();
    }

    private suppressAutoPiPForSession(): void {
        this.autoPiPSuppressedByUser = true;
        this.hiddenSinceLastAutoPiP = false;
        this.autoPiPOpenFailed = false;
    }

    private supportsVideoPiP(): boolean {
        const documentWithPiP = this.host.document as Document & {
            pictureInPictureEnabled?: boolean;
        };
        const prototype = this.host.HTMLVideoElement?.prototype as HTMLVideoElement & {
            requestPictureInPicture?: () => Promise<unknown>;
        };

        return documentWithPiP.pictureInPictureEnabled !== false
            && typeof prototype?.requestPictureInPicture === 'function';
    }

    private getSupportedMode(): PiPMode {
        if (this.iframeBridge?.connected
                || (this.isTopLevel() && typeof this.host.documentPictureInPicture?.requestWindow === 'function')) {
            return 'document';
        }

        return this.supportsVideoPiP() ? 'video' : 'none';
    }

    private isTopLevel(): boolean {
        try {
            return this.host.self === this.host.top;
        } catch {
            return false;
        }
    }

    private handleOpenError(error: unknown, automatic: boolean): void {
        if (automatic) {
            this.autoPiPLastError = this.formatError(error);
        }
        this.log('warn', 'Picture-in-Picture request was rejected', error);

        if (!automatic) {
            const name = error instanceof DOMException ? error.name : '';
            const message = name === 'NotAllowedError'
                ? 'Браузер запретил Picture-in-Picture. Откройте его кнопкой и проверьте разрешения сайта.'
                : 'Не удалось открыть Picture-in-Picture.';

            this.showMessage(message);
        }
    }

    private formatError(error: unknown): string {
        if (error instanceof Error) {
            return `${error.name}: ${error.message}`;
        }

        return String(error);
    }

    private showMessage(message: string): void {
        if (!this.host.document.body) {
            this.log('warn', message);
            return;
        }

        this.toast?.remove();
        const toast = this.host.document.createElement('div');

        toast.textContent = message;
        toast.setAttribute('role', 'status');
        Object.assign(toast.style, {
            background: 'rgba(17, 24, 39, .96)',
            borderRadius: '8px',
            bottom: '88px',
            boxShadow: '0 8px 30px rgba(0, 0, 0, .35)',
            color: '#fff',
            font: '14px/1.4 sans-serif',
            left: '50%',
            maxWidth: '420px',
            padding: '11px 15px',
            position: 'fixed',
            textAlign: 'center',
            transform: 'translateX(-50%)',
            zIndex: '100000'
        });
        this.host.document.body.appendChild(toast);
        this.toast = toast;

        if (this.toastTimer !== undefined) {
            this.host.clearTimeout(this.toastTimer);
        }
        this.toastTimer = this.host.setTimeout(() => {
            toast.remove();
            if (this.toast === toast) {
                this.toast = undefined;
            }
        }, 5_000);
    }

    private log(level: 'error' | 'warn', message: string, error?: unknown): void {
        const logger = this.host.console?.[level] ?? console[level];

        logger.call(this.host.console, `[JitsiBrowserPiP] ${message}`, error ?? '');
    }
}
