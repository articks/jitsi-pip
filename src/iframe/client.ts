import type { DocumentPiPViewState } from '../document-pip-view';
import { participantAvatar, participantName } from '../participants';
import type { BrowserPiPConfig, JitsiHostWindow, JitsiTrack, SelectedParticipant } from '../types';

import { EmbedMediaSender, VIDEO_SLOT_COUNT } from './media';
import {
    avatarUrlForEmbed,
    isAllowedParentOrigin,
    readIframeMessage,
    sendIframeMessage
} from './protocol';
import type { IframeControl, IframeSnapshot, IframeStatus, IframeTile } from './protocol';

interface IframeClientSource {
    getStatus(): IframeStatus;
    getViewState(): DocumentPiPViewState;
    runControl(action: IframeControl): void;
    setToolbarButtonHidden(hidden: boolean): void;
    showError(message: string): void;
}

interface BridgeConnection {
    id: string;
    origin: string;
}

interface MediaWindow {
    automatic: boolean;
    id: string;
    sender: EmbedMediaSender;
}

interface OpenRequest {
    resolve: (opened: boolean) => void;
    timeout: number;
}

const OPEN_TIMEOUT_MS = 8_000;

/** Runs only in the trusted, directly embedded meeting. */
export class IframePiPClient {
    private connection?: BridgeConnection;
    private mediaWindow?: MediaWindow;
    private openRequest?: OpenRequest;
    private readonly participantSlots = new Map<string, number>();
    private statusKey?: string;
    private snapshotKey?: string;
    private readonly labels: Record<string, string>;

    constructor(
            private readonly host: JitsiHostWindow,
            private readonly config: BrowserPiPConfig,
            private readonly source: IframeClientSource
    ) {
        this.labels = Object.fromEntries(
            Object.entries(config).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
                .map(([ key, value ]) => [ key, value.slice(0, 1024) ])
        );
        host.addEventListener('message', this.onMessage);
        host.addEventListener('pagehide', this.disconnect);
        host.addEventListener('pageshow', this.announce);
        this.announce();
    }

    get connected(): boolean {
        return Boolean(this.connection);
    }

    get open(): boolean {
        return Boolean(this.mediaWindow);
    }

    get automatic(): boolean {
        return Boolean(this.mediaWindow?.automatic);
    }

    get pending(): boolean {
        return Boolean(this.openRequest);
    }

    requestOpen(): Promise<boolean> {
        const connection = this.connection;

        if (!connection) {
            return Promise.resolve(false);
        }
        if (this.open) {
            return Promise.resolve(true);
        }
        if (this.pending) {
            return Promise.resolve(false);
        }
        if (!this.source.getStatus().joined) {
            this.source.showError('Чтобы открыть PiP, сначала войдите в конференцию.');
            return Promise.resolve(false);
        }

        return new Promise(resolve => {
            this.openRequest = {
                resolve,
                timeout: this.host.setTimeout(() => {
                    this.close();
                    this.source.showError('Не удалось открыть PiP. Попробуйте кнопку на странице с конференцией.');
                }, OPEN_TIMEOUT_MS)
            };
            sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: 'request-open' });
        });
    }

    close(): void {
        const connection = this.connection;

        if (connection && (this.open || this.pending)) {
            sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: 'request-close' });
        }
        this.clearMediaWindow();
        this.settleOpenRequest(false);
    }

    destroy(): void {
        this.disconnect();
        this.host.removeEventListener('message', this.onMessage);
        this.host.removeEventListener('pagehide', this.disconnect);
        this.host.removeEventListener('pageshow', this.announce);
    }

    update(): void {
        const connection = this.connection;

        if (!connection) {
            return;
        }

        const status = this.source.getStatus();
        const key = JSON.stringify(status);

        if (key !== this.statusKey) {
            sendIframeMessage(this.host.parent, connection.origin, {
                connection: connection.id,
                labels: this.labels,
                lang: this.host.document.documentElement.lang.slice(0, 32),
                status,
                type: 'status'
            });
            this.statusKey = key;
        }
        if (!status.joined) {
            this.close();
        } else if (this.mediaWindow) {
            this.updateMediaWindow(connection, this.mediaWindow);
        }
    }

    private readonly announce = (): void => {
        for (const origin of this.config.allowedParentOrigins ?? []) {
            sendIframeMessage(this.host.parent, origin, { type: 'available' });
        }
    };

    private readonly disconnect = (): void => {
        const connection = this.connection;

        if (connection) {
            sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: 'detach' });
        }
        this.connection = undefined;
        this.statusKey = undefined;
        this.close();
        this.source.setToolbarButtonHidden(false);
    };

    private readonly onMessage = (event: MessageEvent): void => {
        if (event.source !== this.host.parent || !isAllowedParentOrigin(event.origin, this.config.allowedParentOrigins)) {
            return;
        }

        const message = readIframeMessage(event.data);

        if (!message || message.type === 'available') {
            return;
        }

        const connection = this.connection;

        if (message.type === 'toolbar-preference') {
            // Hiding the button alone never starts a media connection or sends status.
            if (!connection) {
                this.source.setToolbarButtonHidden(message.hidden);
            }
            return;
        }

        if (message.type === 'hello') {
            if (connection?.id !== message.connection || connection.origin !== event.origin) {
                this.clearMediaWindow();
                this.settleOpenRequest(false);
                this.connection = { id: message.connection, origin: event.origin };
                this.statusKey = undefined;
            }
            this.source.setToolbarButtonHidden(message.showToolbarButton === false);
            this.update();
            return;
        }

        if (connection?.id !== message.connection || connection.origin !== event.origin) {
            return;
        }

        switch (message.type) {
        case 'detach':
            this.connection = undefined;
            this.statusKey = undefined;
            this.close();
            this.source.setToolbarButtonHidden(false);
            break;
        case 'opened':
            if (this.source.getStatus().joined) {
                this.startMediaWindow(connection, message.windowId, message.automatic);
            } else {
                sendIframeMessage(this.host.parent, connection.origin,
                    { connection: connection.id, type: 'request-close' });
                this.settleOpenRequest(false);
            }
            break;
        case 'open-failed':
            if (this.pending) {
                this.settleOpenRequest(false);
                this.source.showError('Не удалось открыть PiP. Попробуйте кнопку на странице с конференцией.');
            }
            break;
        case 'closed':
            if (this.mediaWindow?.id === message.windowId) {
                this.clearMediaWindow();
                this.settleOpenRequest(false);
            }
            break;
        case 'signal':
            if (this.mediaWindow?.id === message.windowId) {
                this.mediaWindow.sender.handleSignal(message.signal);
            }
            break;
        case 'control':
            if (this.mediaWindow?.id === message.windowId && this.source.getStatus().joined) {
                this.source.runControl(message.action);
            }
            break;
        }
    };

    private startMediaWindow(connection: BridgeConnection, id: string, automatic: boolean): void {
        if (this.mediaWindow?.id === id) {
            this.settleOpenRequest(true);
            return;
        }

        this.clearMediaWindow();

        const reportError = (error: unknown) => {
            sendIframeMessage(this.host.parent, connection.origin, {
                connection: connection.id,
                error: String(error).slice(0, 1024),
                type: 'media-error',
                windowId: id
            });
            if (this.mediaWindow?.id === id) {
                this.clearMediaWindow();
            }
            this.settleOpenRequest(false);
        };

        try {
            const sender = new EmbedMediaSender(
                new this.host.RTCPeerConnection({ iceServers: [] }),
                signal => sendIframeMessage(this.host.parent, connection.origin,
                    { connection: connection.id, signal, type: 'signal', windowId: id }),
                reportError
            );
            const mediaWindow = { automatic, id, sender };

            this.mediaWindow = mediaWindow;
            this.updateMediaWindow(connection, mediaWindow);
            sender.start();
            this.settleOpenRequest(this.mediaWindow === mediaWindow);
        } catch (error) {
            reportError(error);
        }
    }

    private updateMediaWindow(connection: BridgeConnection, mediaWindow: MediaWindow): void {
        const state = this.source.getViewState();
        const tiles = state.participants.slice(0, VIDEO_SLOT_COUNT - 1);
        const tracks = Array<MediaStreamTrack | null>(VIDEO_SLOT_COUNT).fill(null);

        tracks[0] = nativeVideoTrack(state.screenShare?.track ?? state.featuredParticipant?.track);
        const activeIds = new Set(tiles.map(item => item.participant.id));

        for (const id of this.participantSlots.keys()) {
            if (!activeIds.has(id)) {
                this.participantSlots.delete(id);
            }
        }

        // Keep still-visible cameras on the same transceivers when the grid
        // is reordered. Slot zero is reserved for the featured video.
        const reservedSlots = new Set(this.participantSlots.values());
        const participants = tiles.map(item => {
            const id = item.participant.id;
            let slot = this.participantSlots.get(id);

            if (slot === undefined) {
                slot = 1;
                while (reservedSlots.has(slot)) {
                    slot += 1;
                }
                this.participantSlots.set(id, slot);
                reservedSlots.add(slot);
            }
            tracks[slot] = nativeVideoTrack(item.track);

            return { ...this.makeTile(item, Boolean(tracks[slot])), slot };
        });
        const snapshot: IframeSnapshot = {
            audioMuted: state.audioMuted,
            featured: state.featuredParticipant && this.makeTile(state.featuredParticipant, Boolean(tracks[0])),
            participantCounts: state.participantCounts,
            participants,
            screenShare: state.screenShare && {
                hasVideo: Boolean(tracks[0]),
                id: state.screenShare.id,
                label: state.screenShare.label.slice(0, 1024),
                local: state.screenShare.local
            },
            videoMuted: state.videoMuted
        };
        const key = JSON.stringify(snapshot);

        if (key !== this.snapshotKey) {
            sendIframeMessage(this.host.parent, connection.origin, {
                connection: connection.id, snapshot, type: 'snapshot', windowId: mediaWindow.id
            });
            this.snapshotKey = key;
        }
        mediaWindow.sender.setTracks(tracks);
    }

    private makeTile(item: SelectedParticipant, hasVideo: boolean): IframeTile {
        const { participant } = item;

        return {
            avatarURL: avatarUrlForEmbed(participantAvatar(participant), this.host.document.baseURI),
            hasVideo,
            id: participant.id,
            local: Boolean(participant.local),
            name: participantName(participant, this.config.participantLabel).slice(0, 1024)
        };
    }

    private clearMediaWindow(): void {
        this.mediaWindow?.sender.close();
        this.mediaWindow = undefined;
        this.participantSlots.clear();
        this.snapshotKey = undefined;
    }

    private settleOpenRequest(opened: boolean): void {
        const request = this.openRequest;

        if (request) {
            this.openRequest = undefined;
            this.host.clearTimeout(request.timeout);
            request.resolve(opened);
        }
    }
}

function nativeVideoTrack(track?: JitsiTrack): MediaStreamTrack | null {
    const nativeTrack = track?.getTrack?.();

    return nativeTrack?.kind === 'video' && nativeTrack.readyState === 'live' ? nativeTrack : null;
}
