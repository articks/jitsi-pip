export const VIDEO_SLOT_COUNT = 5;

type MediaDescription = { type: 'offer' | 'answer'; sdp: string };

export type EmbedMediaSignal = MediaDescription | { type: 'candidate'; candidate: RTCIceCandidateInit };

abstract class EmbedMediaConnection {
    protected closed = false;
    private localDescriptionSent = false;
    private readonly incomingCandidates: RTCIceCandidateInit[] = [];
    private readonly outgoingCandidates: RTCIceCandidateInit[] = [];
    private queue = Promise.resolve();

    constructor(
            protected readonly peer: RTCPeerConnection,
            private readonly send: (signal: EmbedMediaSignal) => void,
            private readonly onError: (error: unknown) => void
    ) {
        peer.onicecandidate = ({ candidate }) => {
            if (this.closed || !candidate) {
                return;
            }

            try {
                const init = candidate.toJSON();

                if (this.localDescriptionSent) {
                    this.send({ type: 'candidate', candidate: init });
                } else {
                    this.outgoingCandidates.push(init);
                }
            } catch (error) {
                this.fail(error);
            }
        };
        peer.onconnectionstatechange = () => {
            if (peer.connectionState === 'failed') {
                this.fail(new Error('PiP video connection failed'));
            }
        };
    }

    handleSignal(signal: EmbedMediaSignal): void {
        this.enqueue(async () => {
            if (signal.type !== 'candidate') {
                await this.handleDescription(signal);
            } else if (this.peer.remoteDescription) {
                await this.peer.addIceCandidate(signal.candidate);
            } else {
                this.incomingCandidates.push(signal.candidate);
            }
        });
    }

    close(): void {
        if (this.closed) {
            return;
        }

        this.closed = true;
        this.incomingCandidates.length = 0;
        this.outgoingCandidates.length = 0;
        this.peer.onicecandidate = null;
        this.peer.onconnectionstatechange = null;
        this.peer.ontrack = null;
        this.peer.close();
    }

    protected enqueue(task: () => Promise<void>): void {
        if (!this.closed) {
            this.queue = this.queue
                .then(() => this.closed ? undefined : task())
                .catch(error => this.fail(error));
        }
    }

    protected fail(error: unknown): void {
        if (!this.closed) {
            this.close();
            this.onError(error);
        }
    }

    protected async setRemoteDescription(description: MediaDescription): Promise<void> {
        const media = description.sdp.split(/\r?\n/u).filter(line => line.startsWith('m='));

        if (media.length !== VIDEO_SLOT_COUNT || media.some(line => !line.startsWith('m=video '))) {
            throw new Error('PiP video connection requires five video-only media sections');
        }

        await this.peer.setRemoteDescription(description);

        for (const candidate of this.incomingCandidates.splice(0)) {
            if (this.closed) {
                return;
            }
            await this.peer.addIceCandidate(candidate);
        }
    }

    protected async sendDescription(type: MediaDescription['type'], description: RTCSessionDescriptionInit): Promise<void> {
        if (this.closed) {
            return;
        }

        await this.peer.setLocalDescription(description);

        if (this.closed) {
            return;
        }

        const sdp = this.peer.localDescription?.sdp;

        if (!sdp) {
            throw new Error('PiP video connection did not produce a local description');
        }

        this.send({ type, sdp });
        this.localDescriptionSent = true;

        for (const candidate of this.outgoingCandidates.splice(0)) {
            if (this.closed) {
                return;
            }
            this.send({ type: 'candidate', candidate });
        }
    }

    protected abstract handleDescription(description: MediaDescription): Promise<void>;
}

export class EmbedMediaSender extends EmbedMediaConnection {
    private senders: RTCRtpSender[] = [];
    private started = false;
    private tracks: (MediaStreamTrack | null)[] = Array.from({ length: VIDEO_SLOT_COUNT }, () => null);
    private updateQueued = false;

    setTracks(tracks: readonly (MediaStreamTrack | null)[]): void {
        if (this.closed) {
            return;
        }

        const nextTracks = Array.from({ length: VIDEO_SLOT_COUNT }, (_, slot) => {
            const track = tracks[slot];

            return track?.kind === 'video' && track.readyState === 'live' ? track : null;
        });

        if (nextTracks.every((track, slot) => track === this.tracks[slot])) {
            return;
        }

        this.tracks = nextTracks;

        if (this.started && !this.updateQueued) {
            this.updateQueued = true;
            this.enqueue(async () => {
                this.updateQueued = false;
                await this.replaceTracks();
            });
        }
    }

    start(): void {
        if (this.started || this.closed) {
            return;
        }

        this.started = true;
        this.enqueue(async () => {
            this.senders = Array.from({ length: VIDEO_SLOT_COUNT }, () =>
                this.peer.addTransceiver('video', { direction: 'sendonly' }).sender);

            await this.replaceTracks();
            if (!this.closed) {
                await this.sendDescription('offer', await this.peer.createOffer());
            }
        });
    }

    override close(): void {
        super.close();
        this.senders = [];
        this.tracks = [];
    }

    protected async handleDescription(description: MediaDescription): Promise<void> {
        if (description.type === 'answer' && this.peer.localDescription && !this.peer.remoteDescription) {
            await this.setRemoteDescription(description);
        }
    }

    private async replaceTracks(): Promise<void> {
        await Promise.all(this.senders.map((sender, slot) => {
            const track = this.tracks[slot];

            return sender.track !== track ? sender.replaceTrack(track) : undefined;
        }));
    }
}

export class EmbedMediaReceiver extends EmbedMediaConnection {
    constructor(
            peer: RTCPeerConnection,
            send: (signal: EmbedMediaSignal) => void,
            onTrack: (slot: number, track: MediaStreamTrack) => void,
            onError: (error: unknown) => void
    ) {
        super(peer, send, onError);

        peer.ontrack = ({ track, transceiver }) => {
            if (this.closed || track.kind !== 'video') {
                return;
            }

            // This peer adds no transceivers of its own. Its transceiver list
            // follows the video sections in the offer, independent of track event order.
            const slot = peer.getTransceivers().indexOf(transceiver);

            if (slot >= 0 && slot < VIDEO_SLOT_COUNT) {
                try {
                    onTrack(slot, track);
                } catch (error) {
                    this.fail(error);
                }
            }
        };
    }

    protected async handleDescription(description: MediaDescription): Promise<void> {
        if (description.type === 'offer' && !this.peer.remoteDescription) {
            await this.setRemoteDescription(description);
            if (!this.closed) {
                await this.sendDescription('answer', await this.peer.createAnswer());
            }
        }
    }
}
