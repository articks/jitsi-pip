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
  // src/version.ts
  var PLUGIN_VERSION = "1.3.5";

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

  // src/participants.ts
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
  var EmbedMediaReceiver = class extends EmbedMediaConnection {
    constructor(peer, send, onTrack, onError) {
      super(peer, send, onError);
      peer.ontrack = ({ track, transceiver }) => {
        if (this.closed || track.kind !== "video") {
          return;
        }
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
    async handleDescription(description) {
      if (description.type === "offer" && !this.peer.remoteDescription) {
        await this.setRemoteDescription(description);
        if (!this.closed) {
          await this.sendDescription("answer", await this.peer.createAnswer());
        }
      }
    }
  };

  // src/iframe/host.ts
  var SESSION_EVENT = "enterpictureinpicture";
  var CLOSE_EVENTS = ["videoConferenceLeft", "readyToClose"];
  var sessionOwners = /* @__PURE__ */ new WeakMap();
  var IframePiPHost = class {
    constructor(host, frame, api, options) {
      this.host = host;
      this.frame = frame;
      this.api = api;
      this.hideToolbarButton = options?.showToolbarButton === false;
      if (typeof options?.allowParentAvatarUrl === "function") {
        this.allowParentAvatarUrl = options.allowParentAvatarUrl;
      }
      this.origin = getFrameOrigin(frame);
      this.supported = Boolean(this.origin && host.top === host && typeof host.documentPictureInPicture?.requestWindow === "function" && typeof host.RTCPeerConnection === "function" && typeof host.crypto?.randomUUID === "function");
      if (!this.supported && !(this.origin && host.top === host && this.hideToolbarButton)) {
        return;
      }
      host.addEventListener("message", this.onMessage);
      host.addEventListener("pagehide", this.disconnect);
      host.addEventListener("pageshow", this.onPageShow);
      frame.addEventListener("load", this.connect);
      if (this.supported) {
        host.document.addEventListener("visibilitychange", this.onVisibilityChange);
        for (const event of CLOSE_EVENTS) {
          api.addListener?.(event, this.onConferenceLeft);
        }
      }
      api.addListener?.("_willDispose", this.onSdkDispose);
      this.connect();
    }
    active;
    autoEventReceived = false;
    autoSuppressed = false;
    config = normalizeConfig();
    connection;
    dismissTimer;
    disposed = false;
    lang = "";
    lastError;
    mediaSession;
    opening;
    snapshot;
    status;
    hideToolbarButton;
    allowParentAvatarUrl;
    origin;
    supported;
    get destroyed() {
      return this.disposed;
    }
    getState() {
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
    open() {
      return this.openWindow(false);
    }
    close() {
      const opening = this.opening;
      const active = this.active;
      this.opening = void 0;
      this.active = void 0;
      this.snapshot = void 0;
      if (opening) {
        this.send({ error: this.lastError ?? "PiP request cancelled", type: "open-failed" });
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
        this.send({ type: "closed", windowId: active.id });
      }
    }
    destroy() {
      if (this.disposed) {
        return;
      }
      this.disconnect();
      this.disposed = true;
      this.host.removeEventListener("message", this.onMessage);
      this.host.removeEventListener("pagehide", this.disconnect);
      this.host.removeEventListener("pageshow", this.onPageShow);
      this.frame.removeEventListener("load", this.connect);
      if (this.supported) {
        this.host.document.removeEventListener("visibilitychange", this.onVisibilityChange);
        for (const event of CLOSE_EVENTS) {
          this.api.removeListener?.(event, this.onConferenceLeft);
        }
      }
      this.api.removeListener?.("_willDispose", this.onSdkDispose);
    }
    isReady() {
      return Boolean(this.status?.joined && this.supported && !this.disposed && this.frame.isConnected);
    }
    connect = () => {
      if (!this.supported) {
        this.sendToolbarPreference(true);
        return;
      }
      this.resetConnection();
      this.connection = this.host.crypto.randomUUID();
      this.sendHello();
    };
    sendHello() {
      this.send(this.hideToolbarButton ? { showToolbarButton: false, type: "hello" } : { type: "hello" });
    }
    sendToolbarPreference(hidden) {
      const target = this.frame.contentWindow;
      if (this.hideToolbarButton && target && this.origin && this.frame.isConnected && this.host.top === this.host) {
        sendIframeMessage(target, this.origin, { hidden, type: "toolbar-preference" });
      }
    }
    disconnect = () => {
      if (!this.supported) {
        this.sendToolbarPreference(false);
        return;
      }
      this.resetConnection();
      this.send({ type: "detach" });
      this.connection = void 0;
    };
    onPageShow = (event) => {
      if (event.persisted) {
        this.connect();
      }
    };
    resetConnection() {
      this.close();
      this.clearDismissalTimer();
      this.status = void 0;
      this.autoSuppressed = false;
      this.autoEventReceived = false;
      this.lastError = void 0;
      this.releaseMediaSession();
    }
    onConferenceLeft = () => {
      this.close();
      this.clearDismissalTimer();
      if (this.status) {
        this.status = { ...this.status, audioActive: false, captureActive: false, joined: false, videoActive: false };
      }
      this.autoSuppressed = false;
      this.autoEventReceived = false;
      this.releaseMediaSession();
    };
    onSdkDispose = () => this.destroy();
    onMessage = (event) => {
      if (event.origin !== this.origin || !this.frame.isConnected || event.source !== this.frame.contentWindow) {
        return;
      }
      const message = readIframeMessage(event.data);
      if (message?.type === "available") {
        if (this.supported) {
          this.sendHello();
        } else {
          this.sendToolbarPreference(true);
        }
        return;
      }
      if (!message || message.type === "toolbar-preference" || message.connection !== this.connection) {
        return;
      }
      const active = this.active;
      switch (message.type) {
        case "detach":
          this.resetConnection();
          break;
        case "status": {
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
        case "request-open":
          if (active && !active.window.closed) {
            this.send({ automatic: active.automatic, type: "opened", windowId: active.id });
            break;
          }
          void this.open().then((opened) => {
            if (!opened && message.connection === this.connection && !this.opening) {
              this.send({ error: this.lastError ?? "PiP unavailable", type: "open-failed" });
            }
          });
          break;
        case "request-close":
          this.close();
          break;
        case "signal":
          if (active?.id === message.windowId) {
            active.receiver.handleSignal(message.signal);
          }
          break;
        case "snapshot":
          if (active?.id === message.windowId) {
            this.snapshot = message.snapshot;
            this.render(active);
          }
          break;
        case "media-error":
          if (active?.id === message.windowId) {
            this.failMedia(active.id, message.error);
          }
          break;
      }
    };
    onVisibilityChange = () => {
      if (this.host.document.visibilityState === "visible") {
        this.clearDismissalTimer();
        if (this.status?.closeAutoOnReturn && (this.active?.automatic || this.opening?.automatic)) {
          this.close();
        }
      } else {
        this.autoEventReceived = false;
      }
    };
    onAutoPiP = (details) => {
      const reason = details?.enterPictureInPictureReason ?? details?.reason;
      const automatic = reason === "contentoccluded" || !reason && this.host.document.visibilityState === "hidden";
      if (automatic) {
        this.autoEventReceived = true;
      }
      void this.openWindow(automatic);
    };
    syncMediaSession(previous) {
      const status = this.status;
      if (!this.isReady() || !status?.autoOpen || this.autoSuppressed) {
        this.releaseMediaSession();
        return;
      }
      const mediaSession = this.host.navigator.mediaSession;
      const owner = sessionOwners.get(this.host);
      if (!mediaSession?.setActionHandler || owner && owner !== this) {
        return;
      }
      try {
        if (!this.mediaSession || !previous?.captureActive && status.captureActive) {
          mediaSession.setActionHandler(SESSION_EVENT, this.onAutoPiP);
          this.mediaSession = mediaSession;
          sessionOwners.set(this.host, this);
        }
      } catch {
        return;
      }
      this.setCaptureIndicators(status.audioActive, status.videoActive);
    }
    releaseMediaSession() {
      if (sessionOwners.get(this.host) === this) {
        this.setCaptureIndicators(false, false);
        try {
          this.mediaSession?.setActionHandler(SESSION_EVENT, null);
        } catch {
        }
        sessionOwners.delete(this.host);
      }
      this.mediaSession = void 0;
    }
    setCaptureIndicators(audioActive, videoActive) {
      try {
        this.mediaSession?.setMicrophoneActive?.(audioActive);
        this.mediaSession?.setCameraActive?.(videoActive);
      } catch {
      }
    }
    openWindow(automatic) {
      const controller = this.host.documentPictureInPicture;
      if (!this.isReady() || !controller || automatic && (!this.status?.autoOpen || this.autoSuppressed)) {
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
      this.lastError = void 0;
      this.opening = opening;
      const fail = (error) => {
        if (this.opening === opening || this.active?.id === opening.id) {
          this.lastError = describeError(error);
          this.close();
        }
        return false;
      };
      try {
        return controller.requestWindow({ height: 480, preferInitialWindowPlacement: true, width: 240 }).then((pipWindow) => {
          if (this.opening !== opening || !this.isReady() || pipWindow.closed) {
            if (!pipWindow.closed) {
              pipWindow.close();
            }
            return fail("PiP request cancelled");
          }
          try {
            this.initializeWindow(opening, pipWindow);
            return true;
          } catch (error) {
            pipWindow.close();
            return fail(error);
          }
        }).catch(fail);
      } catch (error) {
        return Promise.resolve(fail(error));
      }
    }
    initializeWindow(opening, pipWindow) {
      const { id } = opening;
      const peer = new this.host.RTCPeerConnection({ iceServers: [] });
      const receiver = new EmbedMediaReceiver(
        peer,
        (signal) => this.send({ signal, type: "signal", windowId: id }),
        (slot, track) => this.receiveTrack(id, slot, track),
        (error) => this.failMedia(id, error)
      );
      const document = pipWindow.document;
      let view;
      try {
        document.documentElement.lang = this.lang || this.host.document.documentElement.lang;
        view = new DocumentPiPView(document, this.config, {
          hangup: () => {
            this.sendControl(id, "hangup");
            this.close();
          },
          returnToConference: () => {
            try {
              this.host.focus();
            } catch {
            }
            this.close();
          },
          toggleAudio: () => this.sendControl(id, "toggleAudio"),
          toggleVideo: () => this.sendControl(id, "toggleVideo")
        }, (message, error) => this.host.console.warn("[JitsiBrowserPiPEmbed]", message, error), true);
      } catch (error) {
        receiver.close();
        throw error;
      }
      const active = { ...opening, receiver, tracks: /* @__PURE__ */ new Map(), view, window: pipWindow };
      const connection = this.connection;
      this.active = active;
      this.opening = void 0;
      pipWindow.addEventListener("pagehide", () => {
        if (this.active === active) {
          this.close();
          if (active.automatic) {
            this.clearDismissalTimer();
            this.dismissTimer = this.host.setTimeout(() => {
              this.dismissTimer = void 0;
              if (this.connection === connection && this.isReady() && !this.active && this.host.document.visibilityState === "hidden") {
                this.autoSuppressed = true;
                this.releaseMediaSession();
              }
            }, 0);
          }
        }
      }, { once: true });
      this.render(active);
      this.send({ automatic: opening.automatic, type: "opened", windowId: id });
    }
    clearDismissalTimer() {
      if (this.dismissTimer !== void 0) {
        this.host.clearTimeout(this.dismissTimer);
        this.dismissTimer = void 0;
      }
    }
    receiveTrack(windowId, slot, native) {
      const active = this.active;
      if (active?.id !== windowId) {
        return;
      }
      const previous = active.tracks.get(slot);
      if (previous) {
        this.removeTrackListeners(previous);
      }
      const stream = new this.host.MediaStream([native]);
      const onChange = () => this.render(active);
      const viewTrack = {
        attach: (element) => {
          element.srcObject = stream;
        },
        detach: (element) => {
          element.srcObject = null;
        }
      };
      for (const event of ["mute", "unmute", "ended"]) {
        native.addEventListener(event, onChange);
      }
      active.tracks.set(slot, { native, onChange, viewTrack });
      this.render(active);
    }
    removeTrackListeners({ native, onChange }) {
      for (const event of ["mute", "unmute", "ended"]) {
        native.removeEventListener(event, onChange);
      }
    }
    canLoadParentAvatar(avatarURL) {
      try {
        return this.allowParentAvatarUrl?.(new URL(avatarURL)) === true;
      } catch {
        return false;
      }
    }
    render(active) {
      const snapshot = this.snapshot;
      const trackFor = (slot, hasVideo) => {
        const relay = active.tracks.get(slot);
        return hasVideo && relay && !relay.native.muted && relay.native.readyState === "live" ? relay.viewTrack : void 0;
      };
      const renderTile = (tile, slot) => {
        let avatarURL = avatarUrlForEmbed(tile.avatarURL);
        const hostOrigin = this.host.location.origin;
        if (avatarURL && this.origin !== hostOrigin && avatarURL.startsWith(`${hostOrigin}/`) && !this.canLoadParentAvatar(avatarURL)) {
          avatarURL = void 0;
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
        participants: snapshot?.participants.map((tile) => renderTile(tile, tile.slot)) ?? [],
        screenShare: snapshot?.screenShare && {
          ...snapshot.screenShare,
          track: trackFor(0, snapshot.screenShare.hasVideo)
        },
        videoMuted: snapshot?.videoMuted ?? true
      });
    }
    failMedia(windowId, error) {
      if (this.active?.id === windowId) {
        this.lastError = describeError(error);
        this.host.console.warn("[JitsiBrowserPiPEmbed] PiP media connection failed", error);
        this.close();
      }
    }
    sendControl(windowId, action) {
      this.send({ action, type: "control", windowId });
    }
    send(message) {
      const target = this.frame.contentWindow;
      if (target && this.origin && this.connection) {
        sendIframeMessage(target, this.origin, { ...message, connection: this.connection });
      }
    }
  };
  function getFrameOrigin(frame) {
    try {
      return exactWebOrigin(new URL(frame.src).origin);
    } catch {
      return void 0;
    }
  }
  function describeError(error) {
    return String(error).slice(0, 1024);
  }

  // src/iframe/index.ts
  var attachments = /* @__PURE__ */ new WeakMap();
  if (typeof window !== "undefined") {
    const host = window;
    host.JitsiBrowserPiPEmbed ??= {
      attach: (api, options) => {
        const frame = api.getIFrame();
        const existing = attachments.get(frame);
        if (existing && !existing.destroyed) {
          return existing;
        }
        const attachment = new IframePiPHost(host, frame, api, options);
        attachments.set(frame, attachment);
        return attachment;
      },
      version: PLUGIN_VERSION
    };
  }
})();
