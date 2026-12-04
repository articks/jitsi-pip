import { participantAvatar, participantInitials, participantName } from './participants';
import { DOCUMENT_PIP_STYLES, ICONS } from './styles';
import type {
    BrowserPiPConfig,
    JitsiParticipant,
    JitsiTrack,
    ParticipantCounts,
    SelectedParticipant,
    SelectedScreenShare
} from './types';

type ScreenShareView = Omit<SelectedScreenShare, 'track'> & { track?: JitsiTrack };

export interface DocumentPiPViewState {
    audioMuted: boolean;
    featuredParticipant?: SelectedParticipant;
    participantCounts: ParticipantCounts;
    participants: readonly SelectedParticipant[];
    screenShare?: ScreenShareView;
    videoMuted: boolean;
}

export interface DocumentPiPViewActions {
    hangup(): void;
    returnToConference(): void;
    toggleAudio(): void;
    toggleVideo(): void;
}

interface TileElements {
    attachedTrack?: JitsiTrack;
    avatar: HTMLDivElement;
    avatarCircle: HTMLDivElement;
    avatarInitials?: string;
    avatarUrl?: string;
    name: HTMLDivElement;
    participantId: string;
    root: HTMLDivElement;
    video: HTMLVideoElement;
}

export class DocumentPiPView {
    private readonly audioButton: HTMLButtonElement;
    private readonly conferenceCount: HTMLElement;
    private readonly controls: readonly HTMLButtonElement[];
    private destroyed = false;
    private readonly featured: TileElements;
    private readonly grid: HTMLDivElement;
    private readonly lobbyCount: HTMLElement;
    private readonly root: HTMLDivElement;
    private readonly style: HTMLStyleElement;
    private readonly tiles = new Map<string, TileElements>();
    private readonly videoButton: HTMLButtonElement;

    constructor(
            private readonly document: Document,
            private readonly config: BrowserPiPConfig,
            actions: DocumentPiPViewActions,
            private readonly log: (message: string, error?: unknown) => void = () => undefined,
            private readonly restrictAvatarRequests = false
    ) {
        document.title = config.windowTitle;
        document.documentElement.lang ||= 'ru';
        document.body.replaceChildren();

        this.style = document.createElement('style');
        this.style.textContent = DOCUMENT_PIP_STYLES;
        document.head.appendChild(this.style);

        this.root = document.createElement('div');
        this.grid = document.createElement('div');
        this.featured = this.createTile('', 'jmp-screen-share is-empty', 'jmp-screen-share-video', 'jmp-screen-share-label');
        this.conferenceCount = document.createElement('strong');
        this.lobbyCount = document.createElement('strong');

        const content = document.createElement('div');
        const controls = document.createElement('div');
        const participantCounts = document.createElement('div');

        this.root.className = 'jmp-root';
        this.grid.className = 'jmp-grid';
        this.featured.avatar.classList.add('jmp-featured-avatar');
        this.showEmptyFeaturedTile();
        content.className = 'jmp-content has-screen-share';
        controls.className = 'jmp-controls';
        participantCounts.className = 'jmp-participant-counts';
        participantCounts.setAttribute('aria-live', 'polite');
        participantCounts.append(
            `${config.participantsLabel}: `,
            this.conferenceCount,
            ` · ${config.lobbyLabel}: `,
            this.lobbyCount
        );

        this.audioButton = this.createControl(config.microphoneLabel, ICONS.microphone, () => actions.toggleAudio());
        this.videoButton = this.createControl(config.cameraLabel, ICONS.camera, () => actions.toggleVideo());
        this.controls = [
            this.audioButton,
            this.videoButton,
            this.createControl(config.returnToConferenceLabel, ICONS.return, () => actions.returnToConference()),
            this.createControl(config.hangupLabel, ICONS.hangup, () => actions.hangup(), true)
        ];

        controls.append(...this.controls);
        content.append(this.featured.root, this.grid);
        this.root.append(content, controls, participantCounts);
        document.body.append(this.root);
    }

    update(state: DocumentPiPViewState): void {
        if (this.destroyed) {
            return;
        }

        this.updateFeatured(state.screenShare, state.featuredParticipant);
        this.updateParticipants(state.participants);
        this.conferenceCount.textContent = String(state.participantCounts.conference);
        this.lobbyCount.textContent = String(state.participantCounts.lobby);
        this.updateControls(state.audioMuted, state.videoMuted);
    }

    updateControls(audioMuted: boolean, videoMuted: boolean): void {
        if (this.destroyed) {
            return;
        }

        this.setControlMuted(this.audioButton, audioMuted,
            audioMuted ? this.config.enableMicrophoneLabel : this.config.disableMicrophoneLabel,
            audioMuted ? ICONS.microphoneMuted : ICONS.microphone);
        this.setControlMuted(this.videoButton, videoMuted,
            videoMuted ? this.config.enableCameraLabel : this.config.disableCameraLabel,
            videoMuted ? ICONS.cameraMuted : ICONS.camera);
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.destroyed = true;
        this.detachTileTrack(this.featured);
        for (const tile of this.tiles.values()) {
            this.detachTileTrack(tile);
        }
        this.tiles.clear();
        for (const button of this.controls) {
            button.onclick = null;
        }
        this.root.remove();
        this.style.remove();
    }

    private createControl(label: string, icon: string, handler: () => void, danger = false): HTMLButtonElement {
        const button = this.document.createElement('button');

        button.type = 'button';
        button.className = `jmp-control${danger ? ' is-danger' : ''}`;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.innerHTML = icon;
        button.onclick = handler;

        return button;
    }

    private setControlMuted(button: HTMLButtonElement, muted: boolean, label: string, icon: string): void {
        if (button.getAttribute('aria-pressed') !== String(muted)) {
            button.classList.toggle('is-muted', muted);
            button.innerHTML = icon;
            button.setAttribute('aria-pressed', String(muted));
            button.setAttribute('aria-label', label);
            button.title = label;
        }
    }

    private updateFeatured(screenShare?: ScreenShareView, participant?: SelectedParticipant): void {
        const tile = this.featured;

        tile.root.classList.toggle('is-screen-share', Boolean(screenShare));
        tile.root.classList.toggle('is-speaker', !screenShare && Boolean(participant));
        tile.root.classList.toggle('is-empty', !screenShare && !participant);

        if (screenShare) {
            this.replaceTrack(tile, screenShare.track, `Unable to attach screen share track ${screenShare.id}`);
            tile.participantId = screenShare.id;
            tile.root.setAttribute('aria-label', screenShare.label);
            tile.name.textContent = screenShare.label;
            tile.name.title = screenShare.label;
            tile.avatar.hidden = true;
            tile.video.hidden = !tile.attachedTrack;
        } else if (participant) {
            tile.root.setAttribute('aria-label', participantName(participant.participant, this.config.participantLabel));
            this.updateTile(tile, participant);
        } else {
            this.showEmptyFeaturedTile();
        }
    }

    private showEmptyFeaturedTile(): void {
        const tile = this.featured;

        this.detachTileTrack(tile);
        tile.participantId = '';
        tile.root.setAttribute('aria-label', this.config.noActiveSpeakerLabel);
        tile.video.hidden = true;
        tile.avatar.hidden = true;
        tile.name.innerHTML = ICONS.participantPlaceholder;
        tile.name.removeAttribute('title');
    }

    private updateParticipants(participants: readonly SelectedParticipant[]): void {
        const selectedIds = new Set(participants.map(({ participant }) => participant.id));

        for (const [ id, tile ] of this.tiles) {
            if (!selectedIds.has(id)) {
                this.detachTileTrack(tile);
                tile.root.remove();
                this.tiles.delete(id);
            }
        }

        this.grid.querySelectorAll('.jmp-placeholder').forEach(element => element.remove());

        participants.forEach((item, index) => {
            const { id } = item.participant;
            let tile = this.tiles.get(id);

            if (!tile) {
                tile = this.createTile(id, 'jmp-tile', 'jmp-video', 'jmp-name');
                this.tiles.set(id, tile);
            }

            tile.root.classList.toggle('is-local', Boolean(item.participant.local));
            this.updateTile(tile, item);

            const expectedAtPosition = this.grid.children.item(index);

            if (expectedAtPosition !== tile.root) {
                this.grid.insertBefore(tile.root, expectedAtPosition);
            }
        });

        const visibleCount = participants.length > 2 ? 4 : 2;

        for (let index = participants.length; index < visibleCount; index += 1) {
            this.grid.appendChild(this.createParticipantPlaceholder());
        }

        this.grid.dataset.count = String(visibleCount);
    }

    private createParticipantPlaceholder(): HTMLDivElement {
        const root = this.document.createElement('div');
        const icon = this.document.createElement('div');

        root.className = 'jmp-tile jmp-placeholder';
        root.setAttribute('aria-label', this.config.waitingParticipantLabel);
        icon.className = 'jmp-placeholder-icon';
        icon.innerHTML = ICONS.participantPlaceholder;
        root.appendChild(icon);

        return root;
    }

    private createTile(participantId: string, rootClass: string, videoClass: string, nameClass: string): TileElements {
        const root = this.document.createElement('div');
        const video = this.document.createElement('video');
        const avatar = this.document.createElement('div');
        const avatarCircle = this.document.createElement('div');
        const name = this.document.createElement('div');

        root.className = rootClass;
        video.className = videoClass;
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        avatar.className = 'jmp-avatar';
        avatarCircle.className = 'jmp-avatar-circle';
        name.className = nameClass;

        avatar.appendChild(avatarCircle);
        root.append(avatar, video, name);

        return { avatar, avatarCircle, name, participantId, root, video };
    }

    private updateTile(tile: TileElements, { participant, track }: SelectedParticipant): void {
        const name = participantName(participant, this.config.participantLabel);

        this.replaceTrack(tile, track, `Unable to attach track for ${participant.id}`);
        tile.participantId = participant.id;
        tile.name.textContent = name;
        tile.name.title = name;

        const hasVideo = Boolean(tile.attachedTrack);

        tile.video.hidden = !hasVideo;
        tile.avatar.hidden = hasVideo;

        if (!hasVideo) {
            this.renderTileAvatar(tile, participant);
        }
    }

    private renderTileAvatar(tile: TileElements, participant: JitsiParticipant): void {
        const url = participantAvatar(participant);
        const initials = participantInitials(participant, this.config.participantLabel);

        if (tile.avatarUrl === url && tile.avatarInitials === initials) {
            return;
        }

        tile.avatarInitials = initials;
        tile.avatarUrl = url;
        tile.avatarCircle.textContent = initials;

        if (!url) {
            return;
        }

        const image = this.document.createElement('img');

        image.alt = '';
        if (this.restrictAvatarRequests) {
            image.crossOrigin = 'anonymous';
            image.referrerPolicy = 'no-referrer';
        }
        image.addEventListener('load', () => {
            if (!this.destroyed && tile.root.isConnected && tile.avatarUrl === url && tile.avatarInitials === initials) {
                tile.avatarCircle.replaceChildren(image);
            }
        }, { once: true });
        image.src = url;
    }

    private replaceTrack(tile: TileElements, track: JitsiTrack | undefined, errorMessage: string): void {
        if (tile.attachedTrack === track) {
            return;
        }

        this.detachTileTrack(tile);

        if (!track) {
            return;
        }

        try {
            track.attach(tile.video);
            tile.attachedTrack = track;
        } catch (error) {
            this.log(errorMessage, error);
            return;
        }

        try {
            void tile.video.play()?.catch(() => undefined);
        } catch {
            // The browser may wait for an eligible media source before playing.
        }
    }

    private detachTileTrack(tile: TileElements): void {
        if (tile.attachedTrack) {
            try {
                tile.attachedTrack.detach?.(tile.video);
            } catch (error) {
                this.log(`Unable to detach track for ${tile.participantId}`, error);
            }
            tile.attachedTrack = undefined;
        }

        tile.video.srcObject = null;
    }
}
