import type { ParticipantCounts } from '../types';

import type { EmbedMediaSignal } from './media';

export const BRIDGE_CHANNEL = 'jitsi-browser-pip';
export const ANY_PARENT_ORIGIN = '*';
const PROTOCOL_VERSION = 1;
const MAX_LABEL_LENGTH = 1024;
const MAX_AVATAR_LENGTH = 32_768;

export interface IframeStatus {
    audioActive: boolean;
    autoOpen: boolean;
    captureActive: boolean;
    closeAutoOnReturn: boolean;
    joined: boolean;
    videoActive: boolean;
}

export interface IframeTile {
    avatarURL?: string;
    hasVideo: boolean;
    id: string;
    local: boolean;
    name: string;
}

export interface IframeSnapshot {
    audioMuted: boolean;
    featured?: IframeTile;
    participantCounts: ParticipantCounts;
    participants: (IframeTile & { slot: number; })[];
    screenShare?: { hasVideo: boolean; id: string; label: string; local: boolean; };
    videoMuted: boolean;
}

export type IframeControl = 'toggleAudio' | 'toggleVideo' | 'hangup';

type ConnectedMessage = { connection: string; };
type WindowMessage = { windowId: string; } & ConnectedMessage;

export type IframeMessage = { type: 'available'; }
    | { type: 'toolbar-preference'; hidden: boolean; }
    | (ConnectedMessage & (
        { type: 'hello'; showToolbarButton?: false; }
        | { type: 'detach' | 'request-open' | 'request-close'; }
        | { type: 'open-failed'; error: string; }
        | { type: 'status'; status: IframeStatus; labels: Record<string, string>; lang: string; }
    ))
    | (WindowMessage & (
        { type: 'opened'; automatic: boolean; }
        | { type: 'closed'; }
        | { type: 'control'; action: IframeControl; }
        | { type: 'media-error'; error: string; }
        | { type: 'signal'; signal: EmbedMediaSignal; }
        | { type: 'snapshot'; snapshot: IframeSnapshot; }
    ));

function parseHttpOrigin(value: unknown): URL | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    try {
        const url = new URL(value);

        if ((url.protocol === 'https:' || url.protocol === 'http:')
                && !url.username && !url.password && url.pathname === '/'
                && !url.search && !url.hash) {
            return url;
        }
    } catch {
        // Only non-opaque HTTP(S) origins without a path can be addressed directly.
    }
}

export function exactWebOrigin(value: unknown): string | undefined {
    const url = parseHttpOrigin(value);
    const loopback = url && [ 'localhost', '127.0.0.1', '[::1]' ].includes(url.hostname);

    return url && (url.protocol === 'https:' || loopback) ? url.origin : undefined;
}

export function isAllowedParentOrigin(origin: string, allowedOrigins: readonly string[] = []): boolean {
    const anyParent = allowedOrigins.includes(ANY_PARENT_ORIGIN);
    const exactOrigin = anyParent ? parseHttpOrigin(origin)?.origin : exactWebOrigin(origin);

    return exactOrigin !== undefined && exactOrigin === origin
        && (anyParent || allowedOrigins.includes(exactOrigin));
}

export function avatarUrlForEmbed(value: string | undefined, base?: string): string | undefined {
    if (!value || value.length > MAX_AVATAR_LENGTH) {
        return undefined;
    }

    if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/iu.test(value)) {
        return value;
    }

    try {
        const url = new URL(value, base);

        if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
            return url.href;
        }
    } catch {
        // Avatars with unsupported URLs fall back to initials.
    }
}

export function sendIframeMessage(target: Window, targetOrigin: string, message: IframeMessage): void {
    if (targetOrigin === ANY_PARENT_ORIGIN) {
        // The wildcard only discovers the adapter. Never send conference data to it.
        if (message.type === 'available') {
            target.postMessage({ channel: BRIDGE_CHANNEL, protocol: PROTOCOL_VERSION, type: 'available' }, targetOrigin);
        }
        return;
    }

    target.postMessage({ ...message, channel: BRIDGE_CHANNEL, protocol: PROTOCOL_VERSION }, targetOrigin);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown, limit = MAX_LABEL_LENGTH): value is string {
    return typeof value === 'string' && value.length <= limit;
}

function isId(value: unknown): value is string {
    return isString(value, 128) && value.length > 0;
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isStatus(value: unknown): value is IframeStatus {
    return isRecord(value) && [
        'audioActive', 'autoOpen', 'captureActive', 'closeAutoOnReturn', 'joined', 'videoActive'
    ].every(key => typeof value[key] === 'boolean');
}

function isTile(value: unknown): value is IframeTile {
    return isRecord(value) && isId(value.id) && isString(value.name)
        && typeof value.local === 'boolean' && typeof value.hasVideo === 'boolean'
        && (value.avatarURL === undefined || isString(value.avatarURL, MAX_AVATAR_LENGTH));
}

function isScreenShare(value: unknown): boolean {
    return isRecord(value) && isId(value.id) && isString(value.label)
        && typeof value.local === 'boolean' && typeof value.hasVideo === 'boolean';
}

function isParticipantSlot(value: unknown): value is IframeTile & { slot: number; } {
    return isRecord(value) && typeof value.slot === 'number' && Number.isInteger(value.slot)
        && value.slot >= 1 && value.slot <= 4 && isTile(value);
}

function isSnapshot(value: unknown): value is IframeSnapshot {
    return isRecord(value) && typeof value.audioMuted === 'boolean' && typeof value.videoMuted === 'boolean'
        && isRecord(value.participantCounts)
        && isCount(value.participantCounts.conference) && isCount(value.participantCounts.lobby)
        && (value.featured === undefined || (isTile(value.featured) && !value.featured.local))
        && (value.screenShare === undefined || isScreenShare(value.screenShare))
        && Array.isArray(value.participants) && value.participants.length <= 4
        && value.participants.every(isParticipantSlot)
        && new Set(value.participants.map(tile => tile.slot)).size === value.participants.length;
}

function isSignal(value: unknown): value is EmbedMediaSignal {
    if (!isRecord(value)) {
        return false;
    }

    if (value.type === 'offer' || value.type === 'answer') {
        return isString(value.sdp, 131_072);
    }

    const candidate = value.candidate;

    return value.type === 'candidate' && isRecord(candidate) && isString(candidate.candidate, 8192)
        && (candidate.sdpMid == null || isString(candidate.sdpMid, 128))
        && (candidate.sdpMLineIndex == null || isCount(candidate.sdpMLineIndex))
        && (candidate.usernameFragment == null || isString(candidate.usernameFragment, 128));
}

export function readIframeMessage(raw: unknown): IframeMessage | undefined {
    if (!isRecord(raw) || raw.channel !== BRIDGE_CHANNEL || raw.protocol !== PROTOCOL_VERSION) {
        return undefined;
    }

    if (raw.type === 'available') {
        return { type: 'available' };
    }
    if (raw.type === 'toolbar-preference') {
        return typeof raw.hidden === 'boolean' ? { hidden: raw.hidden, type: 'toolbar-preference' } : undefined;
    }
    if (!isId(raw.connection)) {
        return undefined;
    }

    const connection = raw.connection;
    const type = raw.type;

    switch (type) {
    case 'hello':
        return raw.showToolbarButton === false ? { connection, showToolbarButton: false, type } : { connection, type };
    case 'detach':
    case 'request-open':
    case 'request-close':
        return { connection, type };
    case 'open-failed':
        return isString(raw.error) ? { connection, error: raw.error, type } : undefined;
    case 'status':
        if (isStatus(raw.status) && isRecord(raw.labels) && isString(raw.lang, 32)) {
            const labels = Object.entries(raw.labels);

            if (labels.length <= 32 && labels.every(([ key, value ]) => isString(key, 64) && isString(value))) {
                return { connection, labels: Object.fromEntries(labels) as Record<string, string>,
                    lang: raw.lang, status: raw.status, type };
            }
        }
        return undefined;
    }

    if (!isId(raw.windowId)) {
        return undefined;
    }

    const windowId = raw.windowId;

    switch (type) {
    case 'opened':
        return typeof raw.automatic === 'boolean' ? { automatic: raw.automatic, connection, type, windowId } : undefined;
    case 'closed':
        return { connection, type, windowId };
    case 'control':
        if (raw.action === 'toggleAudio' || raw.action === 'toggleVideo' || raw.action === 'hangup') {
            return { action: raw.action, connection, type, windowId };
        }
        return undefined;
    case 'media-error':
        return isString(raw.error) ? { connection, error: raw.error, type, windowId } : undefined;
    case 'signal':
        return isSignal(raw.signal) ? { connection, signal: raw.signal, type, windowId } : undefined;
    case 'snapshot':
        return isSnapshot(raw.snapshot) ? { connection, snapshot: raw.snapshot, type, windowId } : undefined;
    }
}
