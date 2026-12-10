/*!
 * Jitsi Meet Browser PiP v1.3.5
 * https://github.com/articks/jitsi-pip
 *
 * MIT License
 *
 * Copyright (c) 2026 Dmitry Karasev <articks@gmail.com>
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
"use strict";
(() => {
  // src/iframe/protocol.ts
  var BRIDGE_CHANNEL = "jitsi-browser-pip";
  var ANY_PARENT_ORIGIN = "*";
  var PROTOCOL_VERSION = 1;
  var MAX_LABEL_LENGTH = 1024;
  var MAX_AVATAR_LENGTH = 32768;
  function parseHttpOrigin(value) {
    if (typeof value !== "string") {
      return void 0;
    }
    try {
      const url = new URL(value);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) {
        return url;
      }
    } catch {
    }
  }
  function exactWebOrigin(value) {
    const url = parseHttpOrigin(value);
    const loopback = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url && (url.protocol === "https:" || loopback) ? url.origin : void 0;
  }
  function isAllowedParentOrigin(origin, allowedOrigins = []) {
    const anyParent = allowedOrigins.includes(ANY_PARENT_ORIGIN);
    const exactOrigin = anyParent ? parseHttpOrigin(origin)?.origin : exactWebOrigin(origin);
    return exactOrigin !== void 0 && exactOrigin === origin && (anyParent || allowedOrigins.includes(exactOrigin));
  }
  function avatarUrlForEmbed(value, base) {
    if (!value || value.length > MAX_AVATAR_LENGTH) {
      return void 0;
    }
    if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/iu.test(value)) {
      return value;
    }
    try {
      const url = new URL(value, base);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
        return url.href;
      }
    } catch {
    }
  }
  function sendIframeMessage(target, targetOrigin, message) {
    if (targetOrigin === ANY_PARENT_ORIGIN) {
      if (message.type === "available") {
        target.postMessage({ channel: BRIDGE_CHANNEL, protocol: PROTOCOL_VERSION, type: "available" }, targetOrigin);
      }
      return;
    }
    target.postMessage({ ...message, channel: BRIDGE_CHANNEL, protocol: PROTOCOL_VERSION }, targetOrigin);
  }
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isString(value, limit = MAX_LABEL_LENGTH) {
    return typeof value === "string" && value.length <= limit;
  }
  function isId(value) {
    return isString(value, 128) && value.length > 0;
  }
  function isCount(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  function isStatus(value) {
    return isRecord(value) && [
      "audioActive",
      "autoOpen",
      "captureActive",
      "closeAutoOnReturn",
      "joined",
      "videoActive"
    ].every((key) => typeof value[key] === "boolean");
  }
  function isTile(value) {
    return isRecord(value) && isId(value.id) && isString(value.name) && typeof value.local === "boolean" && typeof value.hasVideo === "boolean" && (value.avatarURL === void 0 || isString(value.avatarURL, MAX_AVATAR_LENGTH));
  }
  function isScreenShare(value) {
    return isRecord(value) && isId(value.id) && isString(value.label) && typeof value.local === "boolean" && typeof value.hasVideo === "boolean";
  }
  function isParticipantSlot(value) {
    return isRecord(value) && typeof value.slot === "number" && Number.isInteger(value.slot) && value.slot >= 1 && value.slot <= 4 && isTile(value);
  }
  function isSnapshot(value) {
    return isRecord(value) && typeof value.audioMuted === "boolean" && typeof value.videoMuted === "boolean" && isRecord(value.participantCounts) && isCount(value.participantCounts.conference) && isCount(value.participantCounts.lobby) && (value.featured === void 0 || isTile(value.featured) && !value.featured.local) && (value.screenShare === void 0 || isScreenShare(value.screenShare)) && Array.isArray(value.participants) && value.participants.length <= 4 && value.participants.every(isParticipantSlot) && new Set(value.participants.map((tile) => tile.slot)).size === value.participants.length;
  }
  function isSignal(value) {
    if (!isRecord(value)) {
      return false;
    }
    if (value.type === "offer" || value.type === "answer") {
      return isString(value.sdp, 131072);
    }
    const candidate = value.candidate;
    return value.type === "candidate" && isRecord(candidate) && isString(candidate.candidate, 8192) && (candidate.sdpMid == null || isString(candidate.sdpMid, 128)) && (candidate.sdpMLineIndex == null || isCount(candidate.sdpMLineIndex)) && (candidate.usernameFragment == null || isString(candidate.usernameFragment, 128));
  }
  function readIframeMessage(raw) {
    if (!isRecord(raw) || raw.channel !== BRIDGE_CHANNEL || raw.protocol !== PROTOCOL_VERSION) {
      return void 0;
    }
    if (raw.type === "available") {
      return { type: "available" };
    }
    if (raw.type === "toolbar-preference") {
      return typeof raw.hidden === "boolean" ? { hidden: raw.hidden, type: "toolbar-preference" } : void 0;
    }
    if (!isId(raw.connection)) {
      return void 0;
    }
    const connection = raw.connection;
    const type = raw.type;
    switch (type) {
      case "hello":
        return raw.showToolbarButton === false ? { connection, showToolbarButton: false, type } : { connection, type };
      case "detach":
      case "request-open":
      case "request-close":
        return { connection, type };
      case "open-failed":
        return isString(raw.error) ? { connection, error: raw.error, type } : void 0;
      case "status":
        if (isStatus(raw.status) && isRecord(raw.labels) && isString(raw.lang, 32)) {
          const labels = Object.entries(raw.labels);
          if (labels.length <= 32 && labels.every(([key, value]) => isString(key, 64) && isString(value))) {
            return {
              connection,
              labels: Object.fromEntries(labels),
              lang: raw.lang,
              status: raw.status,
              type
            };
          }
        }
        return void 0;
    }
    if (!isId(raw.windowId)) {
      return void 0;
    }
    const windowId = raw.windowId;
    switch (type) {
      case "opened":
        return typeof raw.automatic === "boolean" ? { automatic: raw.automatic, connection, type, windowId } : void 0;
      case "closed":
        return { connection, type, windowId };
      case "control":
        if (raw.action === "toggleAudio" || raw.action === "toggleVideo" || raw.action === "hangup") {
          return { action: raw.action, connection, type, windowId };
        }
        return void 0;
      case "media-error":
        return isString(raw.error) ? { connection, error: raw.error, type, windowId } : void 0;
      case "signal":
        return isSignal(raw.signal) ? { connection, signal: raw.signal, type, windowId } : void 0;
      case "snapshot":
        return isSnapshot(raw.snapshot) ? { connection, snapshot: raw.snapshot, type, windowId } : void 0;
    }
  }

  // src/config.ts
  var BUTTON_ID = "browser-pip";
  var TOOLBAR_ICON = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22white%22 stroke-width=%222%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22%3E%3Crect x=%223%22 y=%224%22 width=%2218%22 height=%2216%22 rx=%222%22/%3E%3Crect x=%2212%22 y=%2211%22 width=%227%22 height=%226%22 rx=%221%22 fill=%22white%22 stroke=%22white%22/%3E%3C/svg%3E";
  var DEFAULT_CONFIG = {
    allowedParentOrigins: [],
    autoOpen: true,
    buttonText: "\u041A\u0430\u0440\u0442\u0438\u043D\u043A\u0430 \u0432 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0435",
    cameraLabel: "\u041A\u0430\u043C\u0435\u0440\u0430",
    closeAutoOnReturn: true,
    disableCameraLabel: "\u0412\u044B\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043A\u0430\u043C\u0435\u0440\u0443",
    disableMicrophoneLabel: "\u0412\u044B\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043C\u0438\u043A\u0440\u043E\u0444\u043E\u043D",
    enabled: true,
    enableCameraLabel: "\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043A\u0430\u043C\u0435\u0440\u0443",
    enableMicrophoneLabel: "\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043C\u0438\u043A\u0440\u043E\u0444\u043E\u043D",
    hangupLabel: "\u0417\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044C \u0437\u0432\u043E\u043D\u043E\u043A",
    includeLocalScreenShare: true,
    lobbyLabel: "\u0412 \u043B\u043E\u0431\u0431\u0438",
    maxParticipants: 4,
    microphoneLabel: "\u041C\u0438\u043A\u0440\u043E\u0444\u043E\u043D",
    noActiveSpeakerLabel: "\u041D\u0435\u0442 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0433\u043E \u0441\u043E\u0431\u0435\u0441\u0435\u0434\u043D\u0438\u043A\u0430",
    noScreenShareLabel: "\u041D\u0435\u0442 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0439 \u0434\u0435\u043C\u043E\u043D\u0441\u0442\u0440\u0430\u0446\u0438\u0438",
    participantLabel: "\u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A",
    participantsLabel: "\u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432",
    returnToConferenceLabel: "\u0412\u0435\u0440\u043D\u0443\u0442\u044C\u0441\u044F \u0432 \u043A\u043E\u043D\u0444\u0435\u0440\u0435\u043D\u0446\u0438\u044E",
    screenShareLabel: "\u0414\u0435\u043C\u043E\u043D\u0441\u0442\u0440\u0430\u0446\u0438\u044F",
    showScreenShare: true,
    showToolbarButton: true,
    waitingParticipantLabel: "\u041E\u0436\u0438\u0434\u0430\u0435\u043C \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u0430",
    windowTitle: "PiP",
    youLabel: "\u0412\u044B"
  };
  function normalizeLabel(value, fallback) {
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }
  function clampParticipants(value) {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_CONFIG.maxParticipants;
    }
    return Math.min(4, Math.max(1, Math.trunc(parsed)));
  }
  function normalizeParentOrigins(value) {
    if (value === ANY_PARENT_ORIGIN || Array.isArray(value) && value.some((origin) => typeof origin === "string" && origin.trim() === ANY_PARENT_ORIGIN)) {
      return [ANY_PARENT_ORIGIN];
    }
    return Array.isArray(value) ? [...new Set(value.map(exactWebOrigin).filter((origin) => origin !== void 0))] : [];
  }
  function normalizeConfig(config) {
    return {
      allowedParentOrigins: normalizeParentOrigins(config?.allowedParentOrigins),
      autoOpen: config?.autoOpen ?? DEFAULT_CONFIG.autoOpen,
      buttonText: normalizeLabel(config?.buttonText, DEFAULT_CONFIG.buttonText),
      cameraLabel: normalizeLabel(config?.cameraLabel, DEFAULT_CONFIG.cameraLabel),
      closeAutoOnReturn: config?.closeAutoOnReturn ?? DEFAULT_CONFIG.closeAutoOnReturn,
      disableCameraLabel: normalizeLabel(config?.disableCameraLabel, DEFAULT_CONFIG.disableCameraLabel),
      disableMicrophoneLabel: normalizeLabel(config?.disableMicrophoneLabel, DEFAULT_CONFIG.disableMicrophoneLabel),
      enabled: config?.enabled ?? DEFAULT_CONFIG.enabled,
      enableCameraLabel: normalizeLabel(config?.enableCameraLabel, DEFAULT_CONFIG.enableCameraLabel),
      enableMicrophoneLabel: normalizeLabel(config?.enableMicrophoneLabel, DEFAULT_CONFIG.enableMicrophoneLabel),
      hangupLabel: normalizeLabel(config?.hangupLabel, DEFAULT_CONFIG.hangupLabel),
      includeLocalScreenShare: config?.includeLocalScreenShare ?? DEFAULT_CONFIG.includeLocalScreenShare,
      lobbyLabel: normalizeLabel(config?.lobbyLabel, DEFAULT_CONFIG.lobbyLabel),
      maxParticipants: clampParticipants(config?.maxParticipants),
      microphoneLabel: normalizeLabel(config?.microphoneLabel, DEFAULT_CONFIG.microphoneLabel),
      noActiveSpeakerLabel: normalizeLabel(config?.noActiveSpeakerLabel, DEFAULT_CONFIG.noActiveSpeakerLabel),
      noScreenShareLabel: normalizeLabel(config?.noScreenShareLabel, DEFAULT_CONFIG.noScreenShareLabel),
      participantLabel: normalizeLabel(config?.participantLabel, DEFAULT_CONFIG.participantLabel),
      participantsLabel: normalizeLabel(config?.participantsLabel, DEFAULT_CONFIG.participantsLabel),
      returnToConferenceLabel: normalizeLabel(config?.returnToConferenceLabel, DEFAULT_CONFIG.returnToConferenceLabel),
      screenShareLabel: normalizeLabel(config?.screenShareLabel, DEFAULT_CONFIG.screenShareLabel),
      showScreenShare: config?.showScreenShare ?? DEFAULT_CONFIG.showScreenShare,
      showToolbarButton: config?.showToolbarButton ?? DEFAULT_CONFIG.showToolbarButton,
      waitingParticipantLabel: normalizeLabel(config?.waitingParticipantLabel, DEFAULT_CONFIG.waitingParticipantLabel),
      windowTitle: normalizeLabel(config?.windowTitle, DEFAULT_CONFIG.windowTitle),
      youLabel: normalizeLabel(config?.youLabel, DEFAULT_CONFIG.youLabel)
    };
  }
  function reconcileToolbarButtons(buttons, config) {
    const hasPiPButton = buttons.some((button) => button.id === BUTTON_ID);
    if (!config.showToolbarButton) {
      return hasPiPButton ? buttons.filter((button) => button.id !== BUTTON_ID) : buttons;
    }
    return hasPiPButton ? buttons : [
      ...buttons,
      {
        icon: TOOLBAR_ICON,
        id: BUTTON_ID,
        text: config.buttonText
      }
    ];
  }
  function syncToolbarButtonInConfig(root, config) {
    const currentButtons = Array.isArray(root.customToolbarButtons) ? root.customToolbarButtons : [];
    const buttons = reconcileToolbarButtons(currentButtons, config);
    if (buttons !== currentButtons) {
      root.customToolbarButtons = buttons;
    }
  }
  function prepareJitsiConfig(host) {
    const root = host.config ?? {};
    const config = root.browserPip;
    const normalized = normalizeConfig({
      ...config,
      allowedParentOrigins: config && Object.prototype.hasOwnProperty.call(config, "allowedParentOrigins") ? config.allowedParentOrigins : host.document.currentScript?.getAttribute("data-parent-origins")?.split(",")
    });
    host.config = root;
    root.browserPip = normalized;
    if (normalized.enabled) {
      syncToolbarButtonInConfig(root, normalized);
    }
    return normalized;
  }

  // src/participants.ts
  function getRemoteParticipant(remote, id) {
    if (remote instanceof Map) {
      return remote.get(id);
    }
    return remote?.[id];
  }
  function getRemoteParticipants(remote) {
    if (remote instanceof Map) {
      return remote.values();
    }
    return Object.values(remote ?? {});
  }
  function isRealRemoteParticipant(participant) {
    return Boolean(participant && !participant.local && !participant.fakeParticipant);
  }
  function selectParticipantCounts(state) {
    const participants = state["features/base/participants"];
    let conference = participants?.local ? 1 : 0;
    for (const participant of getRemoteParticipants(participants?.remote)) {
      if (isRealRemoteParticipant(participant)) {
        conference += 1;
      }
    }
    const knockingParticipants = state["features/lobby"]?.knockingParticipants;
    return {
      conference,
      lobby: Array.isArray(knockingParticipants) ? knockingParticipants.length : 0
    };
  }
  function participantName(participant, fallback = "\u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A") {
    return participant.displayName?.trim() || participant.name?.trim() || fallback;
  }
  function participantInitials(participant, fallback = "\u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A") {
    const words = participantName(participant, fallback).split(/\s+/u).filter(Boolean);
    return (words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : words[0]?.slice(0, 2) || "U").toLocaleUpperCase();
  }
  function participantAvatar(participant) {
    return participant.loadableAvatarUrl || participant.avatarURL;
  }
  function selectActiveParticipants(state, limit, excludedParticipantIds = []) {
    const participants = state["features/base/participants"];
    if (!participants?.remote) {
      return [];
    }
    const excluded = new Set(excludedParticipantIds);
    const ids = [];
    const add = (id) => {
      if (!id || excluded.has(id) || ids.includes(id)) {
        return;
      }
      const participant = getRemoteParticipant(participants.remote, id);
      if (isRealRemoteParticipant(participant)) {
        ids.push(id);
      }
    };
    add(participants.dominantSpeaker);
    const active = participants.activeSpeakers || (participants.speakersList instanceof Map ? participants.speakersList.keys() : participants.speakersList?.map(([id]) => id));
    if (active) {
      for (const id of active) {
        add(id);
      }
    }
    for (const participant of getRemoteParticipants(participants.remote)) {
      if (isRealRemoteParticipant(participant)) {
        add(participant.id);
      }
    }
    return ids.slice(0, Math.min(4, Math.max(1, limit))).map((id) => getRemoteParticipant(participants.remote, id)).filter(isRealRemoteParticipant);
  }
  function selectCameraTrack(state, participantId) {
    const tracks = state["features/base/tracks"];
    if (!Array.isArray(tracks)) {
      return void 0;
    }
    const candidates = tracks.filter((track) => {
      const type = track.videoType || track.jitsiTrack?.getVideoType?.();
      const muted = track.muted ?? track.jitsiTrack?.isMuted?.();
      return track.participantId === participantId && track.mediaType === "video" && type !== "desktop" && type !== "screen" && !track.local && !muted && Boolean(track.jitsiTrack);
    });
    return candidates.find((track) => (track.videoType || track.jitsiTrack?.getVideoType?.()) === "camera")?.jitsiTrack || candidates[0]?.jitsiTrack;
  }
  function selectLocalCameraTrack(state) {
    const tracks = state["features/base/tracks"];
    if (!Array.isArray(tracks)) {
      return void 0;
    }
    const candidates = tracks.filter((track) => {
      const type = track.videoType || track.jitsiTrack?.getVideoType?.();
      const muted = track.muted ?? track.jitsiTrack?.isMuted?.();
      return track.local && track.mediaType === "video" && type !== "desktop" && type !== "screen" && !muted && Boolean(track.jitsiTrack);
    });
    return candidates.find((track) => (track.videoType || track.jitsiTrack?.getVideoType?.()) === "camera")?.jitsiTrack || candidates[0]?.jitsiTrack;
  }
  function selectParticipantsWithTracks(state, limit, excludedParticipantIds = []) {
    const normalizedLimit = Math.min(4, Math.max(1, limit));
    const local = state["features/base/participants"]?.local;
    const selected = [];
    if (local) {
      selected.push({
        participant: local,
        track: selectLocalCameraTrack(state)
      });
    }
    const remoteLimit = normalizedLimit - selected.length;
    if (remoteLimit > 0) {
      selected.push(...selectActiveParticipants(state, remoteLimit, excludedParticipantIds).map((participant) => ({
        participant,
        track: selectCameraTrack(state, participant.id)
      })));
    }
    return selected.slice(0, normalizedLimit);
  }
  function selectActiveParticipantWithTrack(state) {
    const participant = selectActiveParticipants(state, 1)[0];
    return participant ? {
      participant,
      track: selectCameraTrack(state, participant.id)
    } : void 0;
  }
  function isScreenShareTrack(track) {
    const type = track.videoType || track.jitsiTrack?.getVideoType?.();
    return track.mediaType === "screenshare" || (track.mediaType === "video" || track.jitsiTrack?.getType?.() === "video") && (type === "desktop" || type === "screen");
  }
  function selectScreenShare(state, includeLocal = true, labels = {}) {
    const tracks = state["features/base/tracks"];
    if (!Array.isArray(tracks)) {
      return void 0;
    }
    const candidates = tracks.filter((track2) => {
      const muted = track2.muted ?? track2.jitsiTrack?.isMuted?.() ?? false;
      return Boolean(track2.jitsiTrack) && isScreenShareTrack(track2) && !muted && (includeLocal || !track2.local);
    });
    if (!candidates.length) {
      return void 0;
    }
    const participants = state["features/base/participants"];
    const latestRemoteShares = state["features/video-layout"]?.remoteScreenShares ?? [];
    const preferredIds = [
      state["features/large-video"]?.participantId,
      ...[...latestRemoteShares].reverse(),
      includeLocal ? participants?.localScreenShare?.id : void 0
    ].filter((id) => Boolean(id));
    const matchesId = (track2, id) => track2.participantId === id || track2.jitsiTrack?.getSourceName?.() === id;
    let selected;
    for (const id of preferredIds) {
      selected = candidates.find((track2) => matchesId(track2, id));
      if (selected) {
        break;
      }
    }
    selected ??= candidates[candidates.length - 1];
    const track = selected.jitsiTrack;
    const sourceName = track.getSourceName?.();
    const virtualParticipant = sourceName ? getRemoteParticipant(participants?.remote, sourceName) : void 0;
    const owner = selected.local ? participants?.local : getRemoteParticipant(participants?.remote, selected.participantId ?? "");
    const displayParticipant = virtualParticipant || owner;
    const local = Boolean(selected.local);
    const participantLabel = labels.participantLabel?.trim() || "\u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A";
    const screenShareLabel = labels.screenShareLabel?.trim() || "\u0414\u0435\u043C\u043E\u043D\u0441\u0442\u0440\u0430\u0446\u0438\u044F";
    const youLabel = labels.youLabel?.trim() || "\u0412\u044B";
    return {
      id: sourceName || selected.participantId || (local ? "local-screen-share" : "screen-share"),
      label: local ? `${screenShareLabel} \u2014 ${youLabel}` : `${screenShareLabel} \u2014 ${displayParticipant ? participantName(displayParticipant, participantLabel) : participantLabel}`,
      local,
      track
    };
  }

  // src/styles.ts
  var DOCUMENT_PIP_STYLES = `
:root {
    color-scheme: dark;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #111827;
    color: #f9fafb;
}
* { box-sizing: border-box; }
html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; }
body { background: #111827; }
.jmp-root { display: grid; grid-template-rows: 1fr auto auto; width: 100%; height: 100%; min-width: 220px; }
.jmp-content { display: grid; grid-template-rows: minmax(0, 1fr); min-height: 0; background: #030712; }
.jmp-content.has-screen-share { grid-template-rows: repeat(2, minmax(0, 1fr)); }
.jmp-screen-share { position: relative; min-width: 0; min-height: 0; margin: 4px 4px 0; overflow: hidden; border: 1px solid #374151; border-radius: 8px; background: #090d16; }
.jmp-screen-share[hidden] { display: none; }
.jmp-screen-share-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #090d16; }
.jmp-screen-share.is-speaker .jmp-screen-share-video { object-fit: cover; background: #111827; }
.jmp-featured-avatar { border-radius: 0; }
.jmp-screen-share-label { position: absolute; left: 10px; bottom: 9px; max-width: calc(100% - 20px); overflow: hidden; padding: 4px 8px; border-radius: 5px; background: rgba(3, 7, 18, .78); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.jmp-screen-share.is-empty { border-style: dashed; background: linear-gradient(145deg, #151f2e, #090d16); }
.jmp-screen-share.is-empty .jmp-screen-share-label { inset: 0; display: grid; place-items: center; max-width: none; padding: 24px; background: transparent; color: #9ca3af; }
.jmp-screen-share.is-empty .jmp-screen-share-label svg { width: clamp(54px, 20vw, 76px); height: clamp(54px, 20vw, 76px); fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.jmp-grid { display: grid; place-items: center; align-content: center; gap: 4px; min-height: 0; padding: 4px; background: #030712; }
.jmp-grid[data-count="1"] { grid-template-columns: 1fr; }
.jmp-grid[data-count="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr); }
.jmp-grid[data-count="3"], .jmp-grid[data-count="4"] { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); }
.jmp-tile { position: relative; width: 100%; height: 100%; max-width: 100%; max-height: 100%; min-width: 0; min-height: 0; overflow: hidden; border-radius: 8px; background: #1f2937; }
.jmp-grid[data-count="2"] .jmp-tile { height: 100%; }
.jmp-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; background: #111827; }
.jmp-tile.is-local .jmp-video { transform: scaleX(-1); }
.jmp-avatar { position: absolute; inset: 0; display: grid; place-items: center; background: linear-gradient(145deg, #263b55, #111827); }
.jmp-avatar-circle { display: grid; place-items: center; width: min(40%, 104px); aspect-ratio: 1; border-radius: 50%; background: #315d8c; font-size: clamp(22px, 9vw, 42px); font-weight: 700; color: white; overflow: hidden; }
.jmp-avatar-circle img { width: 100%; height: 100%; object-fit: cover; }
.jmp-name { position: absolute; left: 8px; right: 8px; bottom: 7px; overflow: hidden; padding: 3px 7px; border-radius: 5px; background: rgba(3, 7, 18, .72); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.jmp-placeholder { display: grid; place-content: center; justify-items: center; border: 1px dashed #4b5563; background: linear-gradient(145deg, #182131, #111827); color: #9ca3af; }
.jmp-placeholder-icon { display: grid; place-items: center; width: clamp(38px, 8vw, 58px); aspect-ratio: 1; border: 1px solid #4b5563; border-radius: 50%; background: #1f2937; color: #cbd5e1; font-size: clamp(24px, 5vw, 36px); font-weight: 300; line-height: 1; }
.jmp-placeholder-icon svg { width: 62%; height: 62%; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.jmp-controls { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 8px 10px; background: #111827; border-top: 1px solid #374151; }
.jmp-control { display: grid; place-items: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 50%; background: #374151; color: #fff; cursor: pointer; }
.jmp-control:hover { background: #4b5563; }
.jmp-control:focus-visible { outline: 2px solid #60a5fa; outline-offset: 2px; }
.jmp-control svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.jmp-control svg.jmp-icon-fill { fill: currentColor; stroke: none; }
.jmp-control.is-muted { background: #f3f4f6; color: #111827; }
.jmp-control.is-danger { margin-left: 6px; background: #dc2626; }
.jmp-control.is-danger:hover { background: #b91c1c; }
.jmp-participant-counts { min-height: 29px; overflow: hidden; padding: 6px 10px 7px; border-top: 1px solid #374151; background: #0f172a; color: #cbd5e1; font-size: 11px; line-height: 15px; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
.jmp-participant-counts strong { color: #fff; font-weight: 700; }
@media (max-height: 220px) {
    .jmp-content.has-screen-share { grid-template-rows: minmax(0, 1fr); }
    .jmp-content.has-screen-share .jmp-grid { display: none; }
    .jmp-controls { padding: 5px; }
    .jmp-control { width: 32px; height: 32px; }
}
`;
  var ICONS = {
    camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 10l4.5-2.5v9L15 14z"/><rect x="3" y="6" width="12" height="12" rx="2"/></svg>',
    cameraMuted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 10l4.5-2.5v9L15 14z"/><rect x="3" y="6" width="12" height="12" rx="2"/><path class="jmp-icon-slash" d="M3 3l18 18"/></svg>',
    hangup: '<svg class="jmp-icon-fill jmp-icon-hangup" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.4 16.8c-.7 0-1.2-.5-1.3-1.2l-.4-2.7c-.1-.8.3-1.5 1-1.9 5.7-3.3 13.5-3.3 19.2 0 .7.4 1.1 1.1 1 1.9l-.4 2.7c-.1.7-.7 1.2-1.4 1.2h-3.2c-.7 0-1.3-.5-1.4-1.2l-.3-2.1c-2.5-.8-5.3-.8-7.8 0l-.3 2.1c-.1.7-.7 1.2-1.4 1.2H3.4z"/></svg>',
    microphone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/></svg>',
    microphoneMuted: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 10.8 5.9M12 18v3M9 21h6"/><path class="jmp-icon-slash" d="M3 3l18 18"/></svg>',
    participantPlaceholder: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5.5 20c.7-4 3-6 6.5-6s5.8 2 6.5 6"/></svg>',
    return: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7l-5 5 5 5M4 12h10a6 6 0 0 1 6 6"/></svg>'
  };

  // src/document-pip-view.ts
  var DocumentPiPView = class {
    constructor(document, config, actions, log = () => void 0, restrictAvatarRequests = false) {
      this.document = document;
      this.config = config;
      this.log = log;
      this.restrictAvatarRequests = restrictAvatarRequests;
      document.title = config.windowTitle;
      document.documentElement.lang ||= "ru";
      document.body.replaceChildren();
      this.style = document.createElement("style");
      this.style.textContent = DOCUMENT_PIP_STYLES;
      document.head.appendChild(this.style);
      this.root = document.createElement("div");
      this.grid = document.createElement("div");
      this.featured = this.createTile("", "jmp-screen-share is-empty", "jmp-screen-share-video", "jmp-screen-share-label");
      this.conferenceCount = document.createElement("strong");
      this.lobbyCount = document.createElement("strong");
      const content = document.createElement("div");
      const controls = document.createElement("div");
      const participantCounts = document.createElement("div");
      this.root.className = "jmp-root";
      this.grid.className = "jmp-grid";
      this.featured.avatar.classList.add("jmp-featured-avatar");
      this.showEmptyFeaturedTile();
      content.className = "jmp-content has-screen-share";
      controls.className = "jmp-controls";
      participantCounts.className = "jmp-participant-counts";
      participantCounts.setAttribute("aria-live", "polite");
      participantCounts.append(
        `${config.participantsLabel}: `,
        this.conferenceCount,
        ` \xB7 ${config.lobbyLabel}: `,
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
    audioButton;
    conferenceCount;
    controls;
    destroyed = false;
    featured;
    grid;
    lobbyCount;
    root;
    style;
    tiles = /* @__PURE__ */ new Map();
    videoButton;
    update(state) {
      if (this.destroyed) {
        return;
      }
      this.updateFeatured(state.screenShare, state.featuredParticipant);
      this.updateParticipants(state.participants);
      this.conferenceCount.textContent = String(state.participantCounts.conference);
      this.lobbyCount.textContent = String(state.participantCounts.lobby);
      this.updateControls(state.audioMuted, state.videoMuted);
    }
    updateControls(audioMuted, videoMuted) {
      if (this.destroyed) {
        return;
      }
      this.setControlMuted(
        this.audioButton,
        audioMuted,
        audioMuted ? this.config.enableMicrophoneLabel : this.config.disableMicrophoneLabel,
        audioMuted ? ICONS.microphoneMuted : ICONS.microphone
      );
      this.setControlMuted(
        this.videoButton,
        videoMuted,
        videoMuted ? this.config.enableCameraLabel : this.config.disableCameraLabel,
        videoMuted ? ICONS.cameraMuted : ICONS.camera
      );
    }
    destroy() {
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
    createControl(label, icon, handler, danger = false) {
      const button = this.document.createElement("button");
      button.type = "button";
      button.className = `jmp-control${danger ? " is-danger" : ""}`;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.innerHTML = icon;
      button.onclick = handler;
      return button;
    }
    setControlMuted(button, muted, label, icon) {
      if (button.getAttribute("aria-pressed") !== String(muted)) {
        button.classList.toggle("is-muted", muted);
        button.innerHTML = icon;
        button.setAttribute("aria-pressed", String(muted));
        button.setAttribute("aria-label", label);
        button.title = label;
      }
    }
    updateFeatured(screenShare, participant) {
      const tile = this.featured;
      tile.root.classList.toggle("is-screen-share", Boolean(screenShare));
      tile.root.classList.toggle("is-speaker", !screenShare && Boolean(participant));
      tile.root.classList.toggle("is-empty", !screenShare && !participant);
      if (screenShare) {
        this.replaceTrack(tile, screenShare.track, `Unable to attach screen share track ${screenShare.id}`);
        tile.participantId = screenShare.id;
        tile.root.setAttribute("aria-label", screenShare.label);
        tile.name.textContent = screenShare.label;
        tile.name.title = screenShare.label;
        tile.avatar.hidden = true;
        tile.video.hidden = !tile.attachedTrack;
      } else if (participant) {
        tile.root.setAttribute("aria-label", participantName(participant.participant, this.config.participantLabel));
        this.updateTile(tile, participant);
      } else {
        this.showEmptyFeaturedTile();
      }
    }
    showEmptyFeaturedTile() {
      const tile = this.featured;
      this.detachTileTrack(tile);
      tile.participantId = "";
      tile.root.setAttribute("aria-label", this.config.noActiveSpeakerLabel);
      tile.video.hidden = true;
      tile.avatar.hidden = true;
      tile.name.innerHTML = ICONS.participantPlaceholder;
      tile.name.removeAttribute("title");
    }
    updateParticipants(participants) {
      const selectedIds = new Set(participants.map(({ participant }) => participant.id));
      for (const [id, tile] of this.tiles) {
        if (!selectedIds.has(id)) {
          this.detachTileTrack(tile);
          tile.root.remove();
          this.tiles.delete(id);
        }
      }
      this.grid.querySelectorAll(".jmp-placeholder").forEach((element) => element.remove());
      participants.forEach((item, index) => {
        const { id } = item.participant;
        let tile = this.tiles.get(id);
        if (!tile) {
          tile = this.createTile(id, "jmp-tile", "jmp-video", "jmp-name");
          this.tiles.set(id, tile);
        }
        tile.root.classList.toggle("is-local", Boolean(item.participant.local));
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
    createParticipantPlaceholder() {
      const root = this.document.createElement("div");
      const icon = this.document.createElement("div");
      root.className = "jmp-tile jmp-placeholder";
      root.setAttribute("aria-label", this.config.waitingParticipantLabel);
      icon.className = "jmp-placeholder-icon";
      icon.innerHTML = ICONS.participantPlaceholder;
      root.appendChild(icon);
      return root;
    }
    createTile(participantId, rootClass, videoClass, nameClass) {
      const root = this.document.createElement("div");
      const video = this.document.createElement("video");
      const avatar = this.document.createElement("div");
      const avatarCircle = this.document.createElement("div");
      const name = this.document.createElement("div");
      root.className = rootClass;
      video.className = videoClass;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      avatar.className = "jmp-avatar";
      avatarCircle.className = "jmp-avatar-circle";
      name.className = nameClass;
      avatar.appendChild(avatarCircle);
      root.append(avatar, video, name);
      return { avatar, avatarCircle, name, participantId, root, video };
    }
    updateTile(tile, { participant, track }) {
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
    renderTileAvatar(tile, participant) {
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
      const image = this.document.createElement("img");
      image.alt = "";
      if (this.restrictAvatarRequests) {
        image.crossOrigin = "anonymous";
        image.referrerPolicy = "no-referrer";
      }
      image.addEventListener("load", () => {
        if (!this.destroyed && tile.root.isConnected && tile.avatarUrl === url && tile.avatarInitials === initials) {
          tile.avatarCircle.replaceChildren(image);
        }
      }, { once: true });
      image.src = url;
    }
    replaceTrack(tile, track, errorMessage) {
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
        void tile.video.play()?.catch(() => void 0);
      } catch {
      }
    }
    detachTileTrack(tile) {
      if (tile.attachedTrack) {
        try {
          tile.attachedTrack.detach?.(tile.video);
        } catch (error) {
          this.log(`Unable to detach track for ${tile.participantId}`, error);
        }
        tile.attachedTrack = void 0;
      }
      tile.video.srcObject = null;
    }
  };

  // src/iframe/media.ts
  var VIDEO_SLOT_COUNT = 5;
  var EmbedMediaConnection = class {
    constructor(peer, send, onError) {
      this.peer = peer;
      this.send = send;
      this.onError = onError;
      peer.onicecandidate = ({ candidate }) => {
        if (this.closed || !candidate) {
          return;
        }
        try {
          const init = candidate.toJSON();
          if (this.localDescriptionSent) {
            this.send({ type: "candidate", candidate: init });
          } else {
            this.outgoingCandidates.push(init);
          }
        } catch (error) {
          this.fail(error);
        }
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "failed") {
          this.fail(new Error("PiP video connection failed"));
        }
      };
    }
    closed = false;
    localDescriptionSent = false;
    incomingCandidates = [];
    outgoingCandidates = [];
    queue = Promise.resolve();
    handleSignal(signal) {
      this.enqueue(async () => {
        if (signal.type !== "candidate") {
          await this.handleDescription(signal);
        } else if (this.peer.remoteDescription) {
          await this.peer.addIceCandidate(signal.candidate);
        } else {
          this.incomingCandidates.push(signal.candidate);
        }
      });
    }
    close() {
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
    enqueue(task) {
      if (!this.closed) {
        this.queue = this.queue.then(() => this.closed ? void 0 : task()).catch((error) => this.fail(error));
      }
    }
    fail(error) {
      if (!this.closed) {
        this.close();
        this.onError(error);
      }
    }
    async setRemoteDescription(description) {
      const media = description.sdp.split(/\r?\n/u).filter((line) => line.startsWith("m="));
      if (media.length !== VIDEO_SLOT_COUNT || media.some((line) => !line.startsWith("m=video "))) {
        throw new Error("PiP video connection requires five video-only media sections");
      }
      await this.peer.setRemoteDescription(description);
      for (const candidate of this.incomingCandidates.splice(0)) {
        if (this.closed) {
          return;
        }
        await this.peer.addIceCandidate(candidate);
      }
    }
    async sendDescription(type, description) {
      if (this.closed) {
        return;
      }
      await this.peer.setLocalDescription(description);
      if (this.closed) {
        return;
      }
      const sdp = this.peer.localDescription?.sdp;
      if (!sdp) {
        throw new Error("PiP video connection did not produce a local description");
      }
      this.send({ type, sdp });
      this.localDescriptionSent = true;
      for (const candidate of this.outgoingCandidates.splice(0)) {
        if (this.closed) {
          return;
        }
        this.send({ type: "candidate", candidate });
      }
    }
  };
  var EmbedMediaSender = class extends EmbedMediaConnection {
    senders = [];
    started = false;
    tracks = Array.from({ length: VIDEO_SLOT_COUNT }, () => null);
    updateQueued = false;
    setTracks(tracks) {
      if (this.closed) {
        return;
      }
      const nextTracks = Array.from({ length: VIDEO_SLOT_COUNT }, (_, slot) => {
        const track = tracks[slot];
        return track?.kind === "video" && track.readyState === "live" ? track : null;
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
    start() {
      if (this.started || this.closed) {
        return;
      }
      this.started = true;
      this.enqueue(async () => {
        this.senders = Array.from({ length: VIDEO_SLOT_COUNT }, () => this.peer.addTransceiver("video", { direction: "sendonly" }).sender);
        await this.replaceTracks();
        if (!this.closed) {
          await this.sendDescription("offer", await this.peer.createOffer());
        }
      });
    }
    close() {
      super.close();
      this.senders = [];
      this.tracks = [];
    }
    async handleDescription(description) {
      if (description.type === "answer" && this.peer.localDescription && !this.peer.remoteDescription) {
        await this.setRemoteDescription(description);
      }
    }
    async replaceTracks() {
      await Promise.all(this.senders.map((sender, slot) => {
        const track = this.tracks[slot];
        return sender.track !== track ? sender.replaceTrack(track) : void 0;
      }));
    }
  };

  // src/iframe/client.ts
  var OPEN_TIMEOUT_MS = 8e3;
  var IframePiPClient = class {
    constructor(host, config, source) {
      this.host = host;
      this.config = config;
      this.source = source;
      this.labels = Object.fromEntries(
        Object.entries(config).filter((entry) => typeof entry[1] === "string").map(([key, value]) => [key, value.slice(0, 1024)])
      );
      host.addEventListener("message", this.onMessage);
      host.addEventListener("pagehide", this.disconnect);
      host.addEventListener("pageshow", this.announce);
      this.announce();
    }
    connection;
    mediaWindow;
    openRequest;
    participantSlots = /* @__PURE__ */ new Map();
    statusKey;
    snapshotKey;
    labels;
    get connected() {
      return Boolean(this.connection);
    }
    get open() {
      return Boolean(this.mediaWindow);
    }
    get automatic() {
      return Boolean(this.mediaWindow?.automatic);
    }
    get pending() {
      return Boolean(this.openRequest);
    }
    requestOpen() {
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
        this.source.showError("\u0427\u0442\u043E\u0431\u044B \u043E\u0442\u043A\u0440\u044B\u0442\u044C PiP, \u0441\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u043E\u0439\u0434\u0438\u0442\u0435 \u0432 \u043A\u043E\u043D\u0444\u0435\u0440\u0435\u043D\u0446\u0438\u044E.");
        return Promise.resolve(false);
      }
      return new Promise((resolve) => {
        this.openRequest = {
          resolve,
          timeout: this.host.setTimeout(() => {
            this.close();
            this.source.showError("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C PiP. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u0441 \u043A\u043E\u043D\u0444\u0435\u0440\u0435\u043D\u0446\u0438\u0435\u0439.");
          }, OPEN_TIMEOUT_MS)
        };
        sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: "request-open" });
      });
    }
    close() {
      const connection = this.connection;
      if (connection && (this.open || this.pending)) {
        sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: "request-close" });
      }
      this.clearMediaWindow();
      this.settleOpenRequest(false);
    }
    destroy() {
      this.disconnect();
      this.host.removeEventListener("message", this.onMessage);
      this.host.removeEventListener("pagehide", this.disconnect);
      this.host.removeEventListener("pageshow", this.announce);
    }
    update() {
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
          type: "status"
        });
        this.statusKey = key;
      }
      if (!status.joined) {
        this.close();
      } else if (this.mediaWindow) {
        this.updateMediaWindow(connection, this.mediaWindow);
      }
    }
    announce = () => {
      for (const origin of this.config.allowedParentOrigins ?? []) {
        sendIframeMessage(this.host.parent, origin, { type: "available" });
      }
    };
    disconnect = () => {
      const connection = this.connection;
      if (connection) {
        sendIframeMessage(this.host.parent, connection.origin, { connection: connection.id, type: "detach" });
      }
      this.connection = void 0;
      this.statusKey = void 0;
      this.close();
      this.source.setToolbarButtonHidden(false);
    };
    onMessage = (event) => {
      if (event.source !== this.host.parent || !isAllowedParentOrigin(event.origin, this.config.allowedParentOrigins)) {
        return;
      }
      const message = readIframeMessage(event.data);
      if (!message || message.type === "available") {
        return;
      }
      const connection = this.connection;
      if (message.type === "toolbar-preference") {
        if (!connection) {
          this.source.setToolbarButtonHidden(message.hidden);
        }
        return;
      }
      if (message.type === "hello") {
        if (connection?.id !== message.connection || connection.origin !== event.origin) {
          this.clearMediaWindow();
          this.settleOpenRequest(false);
          this.connection = { id: message.connection, origin: event.origin };
          this.statusKey = void 0;
        }
        this.source.setToolbarButtonHidden(message.showToolbarButton === false);
        this.update();
        return;
      }
      if (connection?.id !== message.connection || connection.origin !== event.origin) {
        return;
      }
      switch (message.type) {
        case "detach":
          this.connection = void 0;
          this.statusKey = void 0;
          this.close();
          this.source.setToolbarButtonHidden(false);
          break;
        case "opened":
          if (this.source.getStatus().joined) {
            this.startMediaWindow(connection, message.windowId, message.automatic);
          } else {
            sendIframeMessage(
              this.host.parent,
              connection.origin,
              { connection: connection.id, type: "request-close" }
            );
            this.settleOpenRequest(false);
          }
          break;
        case "open-failed":
          if (this.pending) {
            this.settleOpenRequest(false);
            this.source.showError("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C PiP. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u0441 \u043A\u043E\u043D\u0444\u0435\u0440\u0435\u043D\u0446\u0438\u0435\u0439.");
          }
          break;
        case "closed":
          if (this.mediaWindow?.id === message.windowId) {
            this.clearMediaWindow();
            this.settleOpenRequest(false);
          }
          break;
        case "signal":
          if (this.mediaWindow?.id === message.windowId) {
            this.mediaWindow.sender.handleSignal(message.signal);
          }
          break;
        case "control":
          if (this.mediaWindow?.id === message.windowId && this.source.getStatus().joined) {
            this.source.runControl(message.action);
          }
          break;
      }
    };
    startMediaWindow(connection, id, automatic) {
      if (this.mediaWindow?.id === id) {
        this.settleOpenRequest(true);
        return;
      }
      this.clearMediaWindow();
      const reportError = (error) => {
        sendIframeMessage(this.host.parent, connection.origin, {
          connection: connection.id,
          error: String(error).slice(0, 1024),
          type: "media-error",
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
          (signal) => sendIframeMessage(
            this.host.parent,
            connection.origin,
            { connection: connection.id, signal, type: "signal", windowId: id }
          ),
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
    updateMediaWindow(connection, mediaWindow) {
      const state = this.source.getViewState();
      const tiles = state.participants.slice(0, VIDEO_SLOT_COUNT - 1);
      const tracks = Array(VIDEO_SLOT_COUNT).fill(null);
      tracks[0] = nativeVideoTrack(state.screenShare?.track ?? state.featuredParticipant?.track);
      const activeIds = new Set(tiles.map((item) => item.participant.id));
      for (const id of this.participantSlots.keys()) {
        if (!activeIds.has(id)) {
          this.participantSlots.delete(id);
        }
      }
      const reservedSlots = new Set(this.participantSlots.values());
      const participants = tiles.map((item) => {
        const id = item.participant.id;
        let slot = this.participantSlots.get(id);
        if (slot === void 0) {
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
      const snapshot = {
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
          connection: connection.id,
          snapshot,
          type: "snapshot",
          windowId: mediaWindow.id
        });
        this.snapshotKey = key;
      }
      mediaWindow.sender.setTracks(tracks);
    }
    makeTile(item, hasVideo) {
      const { participant } = item;
      return {
        avatarURL: avatarUrlForEmbed(participantAvatar(participant), this.host.document.baseURI),
        hasVideo,
        id: participant.id,
        local: Boolean(participant.local),
        name: participantName(participant, this.config.participantLabel).slice(0, 1024)
      };
    }
    clearMediaWindow() {
      this.mediaWindow?.sender.close();
      this.mediaWindow = void 0;
      this.participantSlots.clear();
      this.snapshotKey = void 0;
    }
    settleOpenRequest(opened) {
      const request = this.openRequest;
      if (request) {
        this.openRequest = void 0;
        this.host.clearTimeout(request.timeout);
        request.resolve(opened);
      }
    }
  };
  function nativeVideoTrack(track) {
    const nativeTrack = track?.getTrack?.();
    return nativeTrack?.kind === "video" && nativeTrack.readyState === "live" ? nativeTrack : null;
  }

  // src/version.ts
  var PLUGIN_VERSION = "1.3.5";

  // src/plugin.ts
  function isAutoPiPProtocolEligible(protocol) {
    return protocol === "https:" || protocol === "file:";
  }
  var CONNECT_TIMEOUT_MS = 3e4;
  var CONNECT_RETRY_MS = 50;
  var JitsiMeetPiPPlugin = class {
    constructor(host, config) {
      this.host = host;
      this.config = config;
    }
    api;
    apiHadOwnNotify = false;
    apiOriginalNotify;
    automatic = false;
    connectDeadline = 0;
    connectTimer;
    destroyed = false;
    documentView;
    documentWindow;
    featuredParticipant;
    fallbackAttachedTrack;
    fallbackCanvas;
    fallbackCanvasKey;
    fallbackCanvasStream;
    fallbackVideo;
    autoPiPEventReceived = false;
    autoPiPHandlerRegistered = false;
    autoPiPHintShown = false;
    autoPiPLastError;
    autoPiPLastReason;
    autoPiPOpenFailed = false;
    autoPiPSuppressedByUser = false;
    closingFallbackProgrammatically = false;
    hiddenSinceLastAutoPiP = false;
    iframeBridge;
    iframeToolbarButtonHidden = false;
    localCaptureActive = false;
    mediaSessionActions = /* @__PURE__ */ new Set();
    pending = false;
    pendingAutomatic = false;
    participantCounts = { conference: 0, lobby: 0 };
    screenShare;
    selected = [];
    store;
    storeUnsubscribe;
    toolbarSyncing = false;
    toast;
    toastTimer;
    waitingForBody = false;
    onBodyReady = () => {
      this.waitingForBody = false;
      this.ensureFallbackVideo();
      this.handleStoreChange();
    };
    onVisibilityChange = () => {
      if (this.iframeBridge) {
        return;
      }
      if (this.host.document.visibilityState !== "visible") {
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
      if (this.config.autoOpen && !this.autoPiPSuppressedByUser && this.hiddenSinceLastAutoPiP && (!this.autoPiPEventReceived || this.autoPiPOpenFailed) && !this.autoPiPHintShown && !this.getState().open) {
        this.autoPiPHintShown = true;
        this.showMessage(this.autoPiPOpenFailed ? "Chrome \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B Auto PiP. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u0435 \xAB\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0430\u044F \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0430 \u0432 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0435\xBB \u0434\u043B\u044F \u0441\u0430\u0439\u0442\u0430." : !isAutoPiPProtocolEligible(this.host.location.protocol) ? "Chrome Auto PiP \u043D\u0435 \u0440\u0430\u0431\u043E\u0442\u0430\u0435\u0442 \u043F\u043E HTTP, \u0434\u0430\u0436\u0435 \u043D\u0430 127.0.0.1. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 Jitsi \u043F\u043E HTTPS; \u0440\u0443\u0447\u043D\u043E\u0439 PiP \u043E\u0441\u0442\u0430\u0451\u0442\u0441\u044F \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D." : this.host.isSecureContext !== true ? "Auto PiP \u0442\u0440\u0435\u0431\u0443\u0435\u0442 \u0437\u0430\u0449\u0438\u0449\u0451\u043D\u043D\u044B\u0439 \u043A\u043E\u043D\u0442\u0435\u043A\u0441\u0442 HTTPS \u0438\u043B\u0438 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u0434\u0440\u0435\u0441 127.0.0.1/localhost." : !this.autoPiPHandlerRegistered ? "\u042D\u0442\u043E\u0442 \u0431\u0440\u0430\u0443\u0437\u0435\u0440 \u043D\u0435 \u0437\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043B \u043E\u0431\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A Auto PiP. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 \u0430\u043A\u0442\u0443\u0430\u043B\u044C\u043D\u044B\u0439 desktop Chrome \u0438\u043B\u0438 Edge." : this.hasActiveLocalCapture() ? "Chrome \u043D\u0435 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u043B Auto PiP. \u0420\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u0435 \xAB\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0443\u044E \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0443 \u0432 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0435\xBB \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u0441\u0430\u0439\u0442\u0430." : "\u0414\u043B\u044F Auto PiP \u0441\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u043A\u0430\u043C\u0435\u0440\u0443 \u0438\u043B\u0438 \u043C\u0438\u043A\u0440\u043E\u0444\u043E\u043D \u0438 \u0440\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u0435 \u0434\u043E\u0441\u0442\u0443\u043F \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0443.");
      }
      this.hiddenSinceLastAutoPiP = false;
    };
    start() {
      if (this.destroyed || !this.config.enabled) {
        return;
      }
      if (!this.isTopLevel() && this.host.parent === this.host.top && this.config.allowedParentOrigins?.length && typeof this.host.RTCPeerConnection === "function") {
        this.iframeBridge = new IframePiPClient(this.host, this.config, {
          getStatus: () => this.getIframeStatus(),
          getViewState: () => this.getDocumentViewState(),
          runControl: (action) => {
            switch (action) {
              case "toggleAudio":
                this.toggleAudio();
                break;
              case "toggleVideo":
                this.toggleVideo();
                break;
              case "hangup":
                this.hangup();
                break;
            }
          },
          setToolbarButtonHidden: (hidden) => this.setIframeToolbarButtonHidden(hidden),
          showError: (message) => this.showMessage(message)
        });
      }
      this.host.document.addEventListener("visibilitychange", this.onVisibilityChange);
      this.installMediaSessionHandlers();
      this.connectDeadline = Date.now() + CONNECT_TIMEOUT_MS;
      this.connectToJitsi();
    }
    getPublicApi() {
      return {
        close: () => this.close(),
        destroy: () => this.destroy(),
        getState: () => this.getState(),
        open: () => this.open(),
        version: PLUGIN_VERSION
      };
    }
    open() {
      return this.openInternal(false);
    }
    close() {
      this.pending = false;
      this.iframeBridge?.close();
      if (this.documentWindow) {
        const pipWindow = this.documentWindow;
        this.cleanupDocumentWindow();
        try {
          pipWindow.close();
        } catch (error) {
          this.log("warn", "Unable to close Document PiP window", error);
        }
      }
      const documentWithPiP = this.host.document;
      if (this.fallbackVideo && documentWithPiP.pictureInPictureElement === this.fallbackVideo && documentWithPiP.exitPictureInPicture) {
        this.closingFallbackProgrammatically = true;
        return documentWithPiP.exitPictureInPicture().catch((error) => this.log("warn", "Unable to exit Video PiP", error)).then(() => {
          this.automatic = false;
          this.closingFallbackProgrammatically = false;
        });
      }
      this.automatic = false;
      return Promise.resolve();
    }
    destroy() {
      if (this.destroyed) {
        return;
      }
      this.destroyed = true;
      void this.close();
      this.iframeBridge?.destroy();
      if (this.connectTimer !== void 0) {
        this.host.clearTimeout(this.connectTimer);
        this.connectTimer = void 0;
      }
      this.storeUnsubscribe?.();
      this.storeUnsubscribe = void 0;
      this.store = void 0;
      if (this.api) {
        if (this.apiHadOwnNotify) {
          this.api.notifyToolbarButtonClicked = this.apiOriginalNotify;
        } else {
          delete this.api.notifyToolbarButtonClicked;
        }
      }
      this.host.document.removeEventListener("visibilitychange", this.onVisibilityChange);
      if (this.waitingForBody) {
        this.host.document.removeEventListener("DOMContentLoaded", this.onBodyReady);
        this.waitingForBody = false;
      }
      this.cleanupMediaSessionHandlers();
      this.detachFallbackTrack();
      this.fallbackCanvasStream?.getTracks().forEach((track) => track.stop());
      this.fallbackCanvasStream = void 0;
      this.fallbackCanvas = void 0;
      this.fallbackVideo?.remove();
      this.fallbackVideo = void 0;
      if (this.toastTimer !== void 0) {
        this.host.clearTimeout(this.toastTimer);
      }
      this.toast?.remove();
      this.toast = void 0;
      this.participantCounts = { conference: 0, lobby: 0 };
      this.featuredParticipant = void 0;
      this.screenShare = void 0;
      this.selected = [];
    }
    getState() {
      const documentWithPiP = this.host.document;
      return {
        autoPiP: {
          captureActive: this.localCaptureActive,
          eventReceived: this.autoPiPEventReceived,
          handlerRegistered: this.autoPiPHandlerRegistered,
          lastError: this.autoPiPLastError,
          lastReason: this.autoPiPLastReason,
          protocolEligible: isAutoPiPProtocolEligible(this.host.location.protocol),
          ready: this.config.autoOpen && !this.autoPiPSuppressedByUser && this.localCaptureActive && this.autoPiPHandlerRegistered && isAutoPiPProtocolEligible(this.host.location.protocol) && this.host.isSecureContext === true,
          secureContext: this.host.isSecureContext === true,
          suppressedByUser: this.autoPiPSuppressedByUser
        },
        automatic: this.iframeBridge?.automatic || this.automatic,
        destroyed: this.destroyed,
        mode: this.getSupportedMode(),
        open: Boolean(this.iframeBridge?.open || this.documentWindow || this.fallbackVideo && documentWithPiP.pictureInPictureElement === this.fallbackVideo),
        participantCounts: { ...this.participantCounts },
        participants: this.selected.map(({ participant }) => participant.id),
        pending: this.iframeBridge?.pending || this.pending,
        screenShare: this.screenShare ? {
          id: this.screenShare.id,
          label: this.screenShare.label,
          local: this.screenShare.local
        } : void 0
      };
    }
    connectToJitsi() {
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
        this.installMediaSessionHandlers();
        this.ensureFallbackVideo();
        this.handleStoreChange();
      }
      if (this.store && (!needsToolbarApi || this.api)) {
        return;
      }
      if (Date.now() >= this.connectDeadline) {
        this.log("error", needsToolbarApi ? "Jitsi APP.store/API were not available within 30 seconds" : "Jitsi APP.store was not available within 30 seconds");
        return;
      }
      this.connectTimer = this.host.setTimeout(() => this.connectToJitsi(), CONNECT_RETRY_MS);
    }
    installToolbarHandler(api) {
      this.api = api;
      this.apiHadOwnNotify = Object.prototype.hasOwnProperty.call(api, "notifyToolbarButtonClicked");
      this.apiOriginalNotify = api.notifyToolbarButtonClicked;
      const plugin = this;
      const original = this.apiOriginalNotify;
      api.notifyToolbarButtonClicked = function notifyToolbarButtonClicked(key, preventExecution) {
        if (key === BUTTON_ID && !plugin.iframeToolbarButtonHidden) {
          void plugin.openInternal(false);
        }
        return original?.call(this, key, preventExecution);
      };
    }
    installMediaSessionHandlers() {
      if (this.iframeBridge) {
        return;
      }
      const mediaSession = this.host.navigator.mediaSession;
      if (!mediaSession?.setActionHandler) {
        return;
      }
      this.installAutoPiPHandler(mediaSession);
      const handlers = {
        hangup: () => this.hangup(),
        togglecamera: () => this.toggleVideo(),
        togglemicrophone: () => this.toggleAudio()
      };
      for (const [action, handler] of Object.entries(handlers)) {
        try {
          mediaSession.setActionHandler(action, handler);
          this.mediaSessionActions.add(action);
        } catch {
        }
      }
    }
    installAutoPiPHandler(mediaSession) {
      const currentMediaSession = mediaSession ?? this.host.navigator.mediaSession;
      if (!currentMediaSession?.setActionHandler) {
        this.autoPiPHandlerRegistered = false;
        this.autoPiPLastError = "Media Session API \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D";
        return;
      }
      try {
        currentMediaSession.setActionHandler(
          "enterpictureinpicture",
          (details) => this.handleMediaSessionPiP(details)
        );
        this.mediaSessionActions.add("enterpictureinpicture");
        this.autoPiPHandlerRegistered = true;
        this.autoPiPLastError = void 0;
      } catch (error) {
        this.autoPiPHandlerRegistered = false;
        this.autoPiPLastError = this.formatError(error);
        this.log("warn", "Automatic Picture-in-Picture action is unavailable", error);
      }
    }
    cleanupMediaSessionHandlers() {
      if (this.iframeBridge) {
        return;
      }
      const mediaSession = this.host.navigator.mediaSession;
      if (!mediaSession?.setActionHandler) {
        return;
      }
      for (const action of this.mediaSessionActions) {
        try {
          mediaSession.setActionHandler(action, null);
        } catch {
        }
      }
      this.mediaSessionActions.clear();
      this.autoPiPHandlerRegistered = false;
    }
    handleMediaSessionPiP(details) {
      const reason = details?.enterPictureInPictureReason ?? details?.reason;
      const automatic = reason === "contentoccluded" || !reason && this.host.document.visibilityState !== "visible";
      this.autoPiPLastReason = reason ?? "unspecified";
      this.autoPiPLastError = void 0;
      if (automatic) {
        this.hiddenSinceLastAutoPiP = true;
        this.autoPiPEventReceived = true;
        this.autoPiPOpenFailed = false;
      }
      if (automatic && (!this.config.autoOpen || this.autoPiPSuppressedByUser)) {
        return;
      }
      void this.openInternal(automatic).then((opened) => {
        if (!automatic || opened) {
          return;
        }
        this.autoPiPOpenFailed = true;
        if (this.host.document.visibilityState === "visible" && !this.autoPiPHintShown) {
          this.autoPiPHintShown = true;
          this.showMessage("Chrome \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B Auto PiP. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u0435 \xAB\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0430\u044F \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0430 \u0432 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u0435\xBB \u0434\u043B\u044F \u0441\u0430\u0439\u0442\u0430.");
        }
      });
    }
    openInternal(automatic) {
      if (this.destroyed || !this.config.enabled || automatic && (!this.config.autoOpen || this.autoPiPSuppressedByUser)) {
        return Promise.resolve(false);
      }
      if (this.documentWindow && !this.documentWindow.closed) {
        return Promise.resolve(true);
      }
      const documentWithPiP = this.host.document;
      if (this.fallbackVideo && documentWithPiP.pictureInPictureElement === this.fallbackVideo) {
        return Promise.resolve(true);
      }
      if (this.pending) {
        return Promise.resolve(false);
      }
      if (this.iframeBridge?.connected) {
        return this.iframeBridge.requestOpen();
      }
      const canUseDocumentPiP = this.isTopLevel() && typeof this.host.documentPictureInPicture?.requestWindow === "function";
      if (canUseDocumentPiP) {
        return this.openDocumentPiP(automatic);
      }
      if (this.supportsVideoPiP()) {
        return this.openVideoPiP(automatic);
      }
      if (!automatic) {
        this.showMessage(this.isTopLevel() ? "\u042D\u0442\u043E\u0442 \u0431\u0440\u0430\u0443\u0437\u0435\u0440 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442 Picture-in-Picture." : "Picture-in-Picture \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D: Jitsi \u043E\u0442\u043A\u0440\u044B\u0442 \u0432\u043D\u0443\u0442\u0440\u0438 iframe.");
      }
      return Promise.resolve(false);
    }
    openDocumentPiP(automatic) {
      const controller = this.host.documentPictureInPicture;
      if (!controller) {
        return Promise.resolve(false);
      }
      this.pending = true;
      this.pendingAutomatic = automatic;
      let request;
      try {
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
      return request.then((pipWindow) => {
        this.pending = false;
        if (this.destroyed) {
          pipWindow.close();
          return false;
        }
        this.automatic = this.pendingAutomatic;
        this.documentWindow = pipWindow;
        this.setupDocumentWindow(pipWindow);
        this.documentView?.update(this.getDocumentViewState());
        pipWindow.addEventListener("pagehide", () => {
          if (this.documentWindow === pipWindow) {
            if (this.automatic) {
              this.suppressAutoPiPForSession();
            }
            this.cleanupDocumentWindow();
          }
        }, { once: true });
        return true;
      }).catch((error) => {
        this.pending = false;
        this.handleOpenError(error, automatic);
        return false;
      });
    }
    openVideoPiP(automatic) {
      this.ensureFallbackVideo();
      const video = this.fallbackVideo;
      if (!video?.requestPictureInPicture) {
        return Promise.resolve(false);
      }
      if (video.readyState < 1) {
        if (!automatic) {
          this.showMessage("\u0412\u0438\u0434\u0435\u043E \u0434\u043B\u044F Picture-in-Picture \u0435\u0449\u0451 \u043F\u043E\u0434\u0433\u043E\u0442\u0430\u0432\u043B\u0438\u0432\u0430\u0435\u0442\u0441\u044F. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443.");
        }
        return Promise.resolve(false);
      }
      this.pending = true;
      this.pendingAutomatic = automatic;
      let request;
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
      }).catch((error) => {
        this.pending = false;
        this.handleOpenError(error, automatic);
        return false;
      });
    }
    setupDocumentWindow(pipWindow) {
      const document = pipWindow.document;
      document.documentElement.lang = this.host.document.documentElement.lang || "ru";
      this.documentView = new DocumentPiPView(document, this.config, {
        hangup: () => this.hangup(),
        returnToConference: () => {
          try {
            this.host.focus();
          } catch {
          }
          void this.close();
        },
        toggleAudio: () => this.toggleAudio(),
        toggleVideo: () => this.toggleVideo()
      }, (message, error) => this.log("warn", message, error));
    }
    handleStoreChange() {
      if (this.destroyed || !this.store) {
        return;
      }
      try {
        const state = this.store.getState();
        this.syncToolbarButtonInStore();
        this.syncMediaSessionCaptureState();
        this.participantCounts = selectParticipantCounts(state);
        this.screenShare = this.config.showScreenShare ? selectScreenShare(state, this.config.includeLocalScreenShare, this.config) : void 0;
        this.featuredParticipant = this.screenShare ? void 0 : selectActiveParticipantWithTrack(state);
        this.selected = selectParticipantsWithTracks(
          state,
          this.config.maxParticipants,
          this.featuredParticipant ? [this.featuredParticipant.participant.id] : []
        );
        this.updateFallbackVideo();
        this.documentView?.update(this.getDocumentViewState());
        this.iframeBridge?.update();
      } catch (error) {
        this.log("warn", "Unable to process Jitsi state update", error);
      }
    }
    getLocalCaptureState() {
      const tracks = this.store?.getState()["features/base/tracks"];
      let audioActive = false;
      let captureActive = false;
      let videoActive = false;
      if (!Array.isArray(tracks)) {
        return { audioActive, captureActive, videoActive };
      }
      for (const trackState of tracks) {
        const jitsiTrack = trackState.jitsiTrack;
        if (!trackState.local || !jitsiTrack || trackState.mediaType !== "audio" && trackState.mediaType !== "video") {
          continue;
        }
        const mediaTrack = jitsiTrack.getTrack?.();
        if (mediaTrack?.readyState === "ended" || this.iframeBridge && (mediaTrack?.readyState !== "live" || ["desktop", "screen"].includes(trackState.videoType ?? jitsiTrack.getVideoType?.() ?? ""))) {
          continue;
        }
        captureActive = true;
        const muted = trackState.muted ?? jitsiTrack.isMuted?.() ?? false;
        if (trackState.mediaType === "audio") {
          audioActive ||= !muted;
        } else {
          videoActive ||= !muted;
        }
      }
      return { audioActive, captureActive, videoActive };
    }
    hasActiveLocalCapture() {
      return this.getLocalCaptureState().captureActive;
    }
    getIframeStatus() {
      const joined = Boolean(this.store && this.host.APP?.conference?.isJoined?.());
      const capture = joined ? this.getLocalCaptureState() : { audioActive: false, captureActive: false, videoActive: false };
      return {
        ...capture,
        autoOpen: this.config.autoOpen,
        closeAutoOnReturn: this.config.closeAutoOnReturn,
        joined
      };
    }
    syncMediaSessionCaptureState() {
      if (this.iframeBridge) {
        this.localCaptureActive = this.getLocalCaptureState().captureActive;
        return;
      }
      const mediaSession = this.host.navigator.mediaSession;
      if (!mediaSession) {
        return;
      }
      const { audioActive, captureActive, videoActive } = this.getLocalCaptureState();
      const captureStarted = captureActive && !this.localCaptureActive;
      this.localCaptureActive = captureActive;
      if (captureStarted) {
        this.installAutoPiPHandler(mediaSession);
      }
      try {
        mediaSession.setMicrophoneActive?.(audioActive);
        mediaSession.setCameraActive?.(videoActive);
      } catch (error) {
        this.log("warn", "Unable to update Media Session capture state", error);
      }
    }
    getToolbarButtonConfig() {
      return {
        buttonText: this.config.buttonText,
        showToolbarButton: this.config.showToolbarButton && !this.iframeToolbarButtonHidden
      };
    }
    setIframeToolbarButtonHidden(hidden) {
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
        this.log("warn", "Unable to update the iframe toolbar button", error);
      }
    }
    /**
     * Jitsi loads config.js asynchronously and can replace window.config after
     * the standalone script has configured its custom button. Reapply the
     * toolbar setting in Redux without changing any other custom buttons.
     */
    syncToolbarButtonInStore(config = this.getToolbarButtonConfig()) {
      const store = this.store;
      if (!store?.dispatch || this.toolbarSyncing) {
        return;
      }
      const state = store.getState();
      const currentConfig = state["features/base/config"];
      const currentButtons = currentConfig && typeof currentConfig === "object" && Array.isArray(currentConfig.customToolbarButtons) ? currentConfig.customToolbarButtons : [];
      const customToolbarButtons = reconcileToolbarButtons(currentButtons, config);
      if (customToolbarButtons === currentButtons) {
        return;
      }
      this.toolbarSyncing = true;
      try {
        store.dispatch({
          config: { customToolbarButtons },
          type: "OVERWRITE_CONFIG"
        });
        if (this.host.config) {
          this.host.config.customToolbarButtons = customToolbarButtons;
        }
      } finally {
        this.toolbarSyncing = false;
      }
    }
    getDocumentViewState() {
      return {
        ...this.getMutedState(),
        featuredParticipant: this.featuredParticipant,
        participantCounts: this.participantCounts,
        participants: this.selected,
        screenShare: this.screenShare
      };
    }
    cleanupDocumentWindow() {
      this.documentView?.destroy();
      this.documentView = void 0;
      this.documentWindow = void 0;
      this.automatic = false;
    }
    ensureFallbackVideo() {
      if (this.fallbackVideo || this.destroyed) {
        return;
      }
      if (!this.host.document.body) {
        if (!this.waitingForBody) {
          this.waitingForBody = true;
          this.host.document.addEventListener("DOMContentLoaded", this.onBodyReady, { once: true });
        }
        return;
      }
      const video = this.host.document.createElement("video");
      video.id = "jitsi-meet-pip-fallback-video";
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("aria-hidden", "true");
      Object.assign(video.style, {
        height: "2px",
        left: "-10px",
        opacity: "0.001",
        pointerEvents: "none",
        position: "fixed",
        top: "-10px",
        width: "2px"
      });
      video.addEventListener("enterpictureinpicture", () => {
        this.pending = false;
        this.automatic = this.pendingAutomatic;
      });
      video.addEventListener("leavepictureinpicture", () => {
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
    ensureFallbackCanvas() {
      if (this.fallbackCanvas || !this.fallbackVideo) {
        return;
      }
      const canvas = this.host.document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      this.fallbackCanvas = canvas;
      if (typeof canvas.captureStream === "function") {
        try {
          this.fallbackCanvasStream = canvas.captureStream(1);
        } catch (error) {
          this.log("warn", "Canvas captureStream is unavailable", error);
        }
      }
    }
    updateFallbackVideo() {
      this.ensureFallbackVideo();
      if (!this.fallbackVideo) {
        return;
      }
      const item = this.featuredParticipant ?? this.selected.find(({ participant }) => !participant.local) ?? this.selected[0];
      const nextTrack = this.screenShare?.track ?? item?.track;
      if (this.fallbackAttachedTrack !== nextTrack) {
        this.detachFallbackTrack();
        if (nextTrack) {
          try {
            this.fallbackVideo.srcObject = null;
            nextTrack.attach(this.fallbackVideo);
            this.fallbackAttachedTrack = nextTrack;
          } catch (error) {
            this.log("warn", "Unable to attach fallback video track", error);
          }
        }
      }
      if (!this.fallbackAttachedTrack) {
        const canvasKey = item?.participant ? `${item.participant.id}:${participantName(item.participant, this.config.participantLabel)}` : "empty";
        if (this.fallbackCanvasKey !== canvasKey) {
          this.fallbackCanvasKey = canvasKey;
          this.drawFallbackCanvas(item?.participant);
        }
        if (this.fallbackCanvasStream && this.fallbackVideo.srcObject !== this.fallbackCanvasStream) {
          this.fallbackVideo.srcObject = this.fallbackCanvasStream;
        }
      }
      this.playVideo(this.fallbackVideo);
    }
    detachFallbackTrack() {
      if (this.fallbackAttachedTrack && this.fallbackVideo) {
        try {
          this.fallbackAttachedTrack.detach?.(this.fallbackVideo);
        } catch (error) {
          this.log("warn", "Unable to detach fallback track", error);
        }
      }
      this.fallbackAttachedTrack = void 0;
      if (this.fallbackVideo) {
        this.fallbackVideo.srcObject = null;
      }
    }
    playVideo(video) {
      try {
        const result = video.play();
        if (result && typeof result.catch === "function") {
          void result.catch(() => void 0);
        }
      } catch {
      }
    }
    drawFallbackCanvas(participant) {
      const canvas = this.fallbackCanvas;
      const context = canvas?.getContext("2d");
      if (!canvas || !context) {
        return;
      }
      const name = participant ? participantName(participant, this.config.participantLabel) : this.config.noActiveSpeakerLabel;
      const initials = participant ? participantInitials(participant, this.config.participantLabel) : "\u2026";
      context.fillStyle = "#111827";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#315d8c";
      context.beginPath();
      context.arc(canvas.width / 2, 145, 76, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "#ffffff";
      context.font = "700 52px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(initials, canvas.width / 2, 145);
      context.font = "28px sans-serif";
      context.fillText(name.slice(0, 38), canvas.width / 2, 270);
      const streamTrack = this.fallbackCanvasStream?.getVideoTracks()[0];
      streamTrack?.requestFrame?.();
    }
    getMutedState() {
      const conference = this.host.APP?.conference;
      return {
        audioMuted: conference?.isLocalAudioMuted?.() ?? false,
        videoMuted: conference?.isLocalVideoMuted?.() ?? false
      };
    }
    updateControlState() {
      if (this.documentView) {
        const { audioMuted, videoMuted } = this.getMutedState();
        this.documentView.updateControls(audioMuted, videoMuted);
      }
      this.iframeBridge?.update();
    }
    toggleAudio() {
      try {
        this.host.APP?.conference?.toggleAudioMuted?.(false);
        this.updateControlState();
      } catch (error) {
        this.log("warn", "Unable to toggle microphone", error);
      }
    }
    toggleVideo() {
      try {
        this.host.APP?.conference?.toggleVideoMuted?.(false, true);
        this.updateControlState();
      } catch (error) {
        this.log("warn", "Unable to toggle camera", error);
      }
    }
    hangup() {
      try {
        this.host.APP?.conference?.hangup?.(false);
      } catch (error) {
        this.log("warn", "Unable to hang up", error);
      }
      void this.close();
    }
    suppressAutoPiPForSession() {
      this.autoPiPSuppressedByUser = true;
      this.hiddenSinceLastAutoPiP = false;
      this.autoPiPOpenFailed = false;
    }
    supportsVideoPiP() {
      const documentWithPiP = this.host.document;
      const prototype = this.host.HTMLVideoElement?.prototype;
      return documentWithPiP.pictureInPictureEnabled !== false && typeof prototype?.requestPictureInPicture === "function";
    }
    getSupportedMode() {
      if (this.iframeBridge?.connected || this.isTopLevel() && typeof this.host.documentPictureInPicture?.requestWindow === "function") {
        return "document";
      }
      return this.supportsVideoPiP() ? "video" : "none";
    }
    isTopLevel() {
      try {
        return this.host.self === this.host.top;
      } catch {
        return false;
      }
    }
    handleOpenError(error, automatic) {
      if (automatic) {
        this.autoPiPLastError = this.formatError(error);
      }
      this.log("warn", "Picture-in-Picture request was rejected", error);
      if (!automatic) {
        const name = error instanceof DOMException ? error.name : "";
        const message = name === "NotAllowedError" ? "\u0411\u0440\u0430\u0443\u0437\u0435\u0440 \u0437\u0430\u043F\u0440\u0435\u0442\u0438\u043B Picture-in-Picture. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u0435\u0433\u043E \u043A\u043D\u043E\u043F\u043A\u043E\u0439 \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u044F \u0441\u0430\u0439\u0442\u0430." : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C Picture-in-Picture.";
        this.showMessage(message);
      }
    }
    formatError(error) {
      if (error instanceof Error) {
        return `${error.name}: ${error.message}`;
      }
      return String(error);
    }
    showMessage(message) {
      if (!this.host.document.body) {
        this.log("warn", message);
        return;
      }
      this.toast?.remove();
      const toast = this.host.document.createElement("div");
      toast.textContent = message;
      toast.setAttribute("role", "status");
      Object.assign(toast.style, {
        background: "rgba(17, 24, 39, .96)",
        borderRadius: "8px",
        bottom: "88px",
        boxShadow: "0 8px 30px rgba(0, 0, 0, .35)",
        color: "#fff",
        font: "14px/1.4 sans-serif",
        left: "50%",
        maxWidth: "420px",
        padding: "11px 15px",
        position: "fixed",
        textAlign: "center",
        transform: "translateX(-50%)",
        zIndex: "100000"
      });
      this.host.document.body.appendChild(toast);
      this.toast = toast;
      if (this.toastTimer !== void 0) {
        this.host.clearTimeout(this.toastTimer);
      }
      this.toastTimer = this.host.setTimeout(() => {
        toast.remove();
        if (this.toast === toast) {
          this.toast = void 0;
        }
      }, 5e3);
    }
    log(level, message, error) {
      const logger = this.host.console?.[level] ?? console[level];
      logger.call(this.host.console, `[JitsiBrowserPiP] ${message}`, error ?? "");
    }
  };

  // src/index.ts
  function bootstrap(host) {
    if (host.JitsiBrowserPiP) {
      host.console.warn("[JitsiBrowserPiP] Plugin is already loaded.");
      return;
    }
    const config = prepareJitsiConfig(host);
    const plugin = new JitsiMeetPiPPlugin(host, config);
    host.JitsiBrowserPiP = plugin.getPublicApi();
    plugin.start();
  }
  if (typeof window !== "undefined") {
    bootstrap(window);
  }
})();
