import { describe, expect, it, vi } from 'vitest';

import { EmbedMediaReceiver, EmbedMediaSender, VIDEO_SLOT_COUNT } from '../src/iframe/media';
import type { EmbedMediaSignal } from '../src/iframe/media';

const VIDEO_SDP = [
    'v=0',
    ...Array.from({ length: VIDEO_SLOT_COUNT }, (_, slot) => `m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:video-${slot}`),
    ''
].join('\r\n');

function makeTransceiver() {
    const sender = {
        track: null as MediaStreamTrack | null,
        replaceTrack: vi.fn(async (track: MediaStreamTrack | null) => {
            sender.track = track;
        })
    };

    return { sender };
}

function makePeer() {
    const transceivers: ReturnType<typeof makeTransceiver>[] = [];
    const peer = {
        connectionState: 'new',
        localDescription: null as RTCSessionDescriptionInit | null,
        remoteDescription: null as RTCSessionDescriptionInit | null,
        onconnectionstatechange: null as (() => void) | null,
        onicecandidate: null as ((event: Pick<RTCPeerConnectionIceEvent, 'candidate'>) => void) | null,
        ontrack: null as ((event: Pick<RTCTrackEvent, 'track' | 'transceiver'>) => void) | null,
        addIceCandidate: vi.fn(async (_candidate: RTCIceCandidateInit) => undefined),
        addTransceiver: vi.fn(() => {
            const transceiver = makeTransceiver();

            transceivers.push(transceiver);
            return transceiver;
        }),
        close: vi.fn(),
        createAnswer: vi.fn(async (): Promise<RTCSessionDescriptionInit> => ({ type: 'answer', sdp: VIDEO_SDP })),
        createOffer: vi.fn(async (): Promise<RTCSessionDescriptionInit> => ({ type: 'offer', sdp: VIDEO_SDP })),
        getTransceivers: () => transceivers,
        setLocalDescription: vi.fn(async (description: RTCSessionDescriptionInit) => {
            peer.localDescription = description;
        }),
        setRemoteDescription: vi.fn(async (description: RTCSessionDescriptionInit) => {
            peer.remoteDescription = description;
        })
    };

    return { peer, connection: peer as unknown as RTCPeerConnection, transceivers };
}

function makeTrack(kind = 'video', readyState: MediaStreamTrackState = 'live'): MediaStreamTrack {
    return { kind, readyState, stop: vi.fn() } as unknown as MediaStreamTrack;
}

function makeCandidate(value: string) {
    const init = { candidate: value, sdpMid: 'video-0', sdpMLineIndex: 0 };

    return { init, candidate: { toJSON: () => init } as RTCIceCandidate };
}

describe('cross-origin PiP video connection', () => {
    it('reuses five video-only senders and sends descriptions before ICE', async () => {
        const { peer, connection, transceivers } = makePeer();
        const send = vi.fn<(signal: EmbedMediaSignal) => void>();
        const onError = vi.fn();
        const sender = new EmbedMediaSender(connection, send, onError);
        const screen = makeTrack();
        const camera = makeTrack();
        const audio = makeTrack('audio');
        const ended = makeTrack('video', 'ended');
        const ice = makeCandidate('sender ICE');
        const earlyAnswerIce = makeCandidate('early answer ICE');

        peer.setLocalDescription.mockImplementationOnce(async description => {
            peer.localDescription = description;
            peer.onicecandidate?.(ice);
            expect(send).not.toHaveBeenCalled();
        });
        sender.setTracks([ screen, camera, audio, ended ]);
        sender.start();
        sender.start();
        sender.handleSignal({ type: 'candidate', candidate: earlyAnswerIce.init });
        sender.handleSignal({ type: 'answer', sdp: VIDEO_SDP });

        await vi.waitFor(() => {
            expect(peer.addIceCandidate).toHaveBeenCalledOnce();
        });

        expect(peer.addTransceiver).toHaveBeenCalledTimes(VIDEO_SLOT_COUNT);
        expect(peer.addTransceiver.mock.calls).toEqual(Array.from({ length: VIDEO_SLOT_COUNT }, () =>
            [ 'video', { direction: 'sendonly' } ]));
        expect(transceivers.map(({ sender: slot }) => slot.track)).toEqual([ screen, camera, null, null, null ]);
        expect(send.mock.calls).toEqual([
            [ { type: 'offer', sdp: VIDEO_SDP } ],
            [ { type: 'candidate', candidate: ice.init } ]
        ]);
        expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: VIDEO_SDP });
        expect(peer.addIceCandidate).toHaveBeenCalledWith(earlyAnswerIce.init);

        sender.setTracks([ null, camera ]);
        sender.setTracks([ camera ]);
        sender.setTracks([ camera ]);

        await vi.waitFor(() => {
            expect(transceivers.map(({ sender: slot }) => slot.track)).toEqual([ camera, null, null, null, null ]);
        });

        expect(transceivers[0].sender.replaceTrack.mock.calls).toEqual([ [ screen ], [ camera ] ]);
        expect(transceivers[1].sender.replaceTrack.mock.calls).toEqual([ [ camera ], [ null ] ]);
        expect(peer.createOffer).toHaveBeenCalledOnce();
        expect(onError).not.toHaveBeenCalled();

        sender.close();
        sender.close();
        sender.setTracks([ screen ]);
        sender.handleSignal({ type: 'candidate', candidate: { candidate: 'late' } });

        expect(screen.stop).not.toHaveBeenCalled();
        expect(camera.stop).not.toHaveBeenCalled();
        expect(peer.close).toHaveBeenCalledOnce();
        expect(peer.onicecandidate).toBeNull();
        expect(peer.onconnectionstatechange).toBeNull();
    });

    it('buffers remote ICE and maps received video to negotiated slots in any event order', async () => {
        const { peer, connection, transceivers } = makePeer();
        const send = vi.fn<(signal: EmbedMediaSignal) => void>();
        const onTrack = vi.fn();
        const onError = vi.fn();
        const receiver = new EmbedMediaReceiver(connection, send, onTrack, onError);
        const first = makeCandidate('first');
        const second = makeCandidate('second');
        const answerIce = makeCandidate('answer');

        peer.setRemoteDescription.mockImplementationOnce(async description => {
            expect(peer.addIceCandidate).not.toHaveBeenCalled();
            peer.remoteDescription = description;
            transceivers.push(...Array.from({ length: VIDEO_SLOT_COUNT }, () => makeTransceiver()));
        });
        peer.setLocalDescription.mockImplementationOnce(async description => {
            peer.localDescription = description;
            peer.onicecandidate?.(answerIce);
        });

        receiver.handleSignal({ type: 'candidate', candidate: first.init });
        receiver.handleSignal({ type: 'offer', sdp: VIDEO_SDP });
        receiver.handleSignal({ type: 'candidate', candidate: second.init });

        await vi.waitFor(() => {
            expect(peer.addIceCandidate.mock.calls).toEqual([ [ first.init ], [ second.init ] ]);
        });

        expect(send.mock.calls).toEqual([
            [ { type: 'answer', sdp: VIDEO_SDP } ],
            [ { type: 'candidate', candidate: answerIce.init } ]
        ]);

        const screen = makeTrack();
        const camera = makeTrack();

        peer.ontrack?.({ track: camera, transceiver: transceivers[4] as unknown as RTCRtpTransceiver });
        peer.ontrack?.({ track: screen, transceiver: transceivers[0] as unknown as RTCRtpTransceiver });
        peer.ontrack?.({ track: makeTrack('audio'), transceiver: transceivers[1] as unknown as RTCRtpTransceiver });
        peer.ontrack?.({ track: makeTrack(), transceiver: makeTransceiver() as unknown as RTCRtpTransceiver });

        expect(onTrack.mock.calls).toEqual([ [ 4, camera ], [ 0, screen ] ]);
        expect(onError).not.toHaveBeenCalled();

        receiver.close();
        expect(peer.ontrack).toBeNull();
    });

    it('drops pending negotiation on close even if the outstanding offer later resolves', async () => {
        const { peer, connection } = makePeer();
        const send = vi.fn();
        const onError = vi.fn();
        const sender = new EmbedMediaSender(connection, send, onError);
        let resolveOffer!: (description: RTCSessionDescriptionInit) => void;

        peer.createOffer.mockReturnValueOnce(new Promise(resolve => {
            resolveOffer = resolve;
        }));

        sender.start();
        await vi.waitFor(() => expect(peer.createOffer).toHaveBeenCalledOnce());
        sender.close();
        resolveOffer({ type: 'offer', sdp: VIDEO_SDP });
        await Promise.resolve();

        expect(peer.setLocalDescription).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });

    it('closes on a failed connection and rejects offers with additional media', async () => {
        const { peer, connection } = makePeer();
        const onError = vi.fn();
        const sender = new EmbedMediaSender(connection, vi.fn(), onError);

        peer.connectionState = 'failed';
        peer.onconnectionstatechange?.();
        expect(peer.close).toHaveBeenCalledOnce();
        expect(onError).toHaveBeenCalledExactlyOnceWith(new Error('PiP video connection failed'));
        sender.close();
        expect(peer.close).toHaveBeenCalledOnce();

        const remote = makePeer();
        const receiverError = vi.fn();
        const receiver = new EmbedMediaReceiver(remote.connection, vi.fn(), vi.fn(), receiverError);

        receiver.handleSignal({ type: 'offer', sdp: `${VIDEO_SDP}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n` });

        await vi.waitFor(() => expect(receiverError).toHaveBeenCalledOnce());
        expect(remote.peer.setRemoteDescription).not.toHaveBeenCalled();
        expect(remote.peer.close).toHaveBeenCalledOnce();
    });
});
