import type {
    BrowserPiPConfig,
    BrowserPiPConfigInput,
    JitsiCustomToolbarButton,
    JitsiGlobalConfig,
    JitsiHostWindow
} from './types';
import { ANY_PARENT_ORIGIN, exactWebOrigin } from './iframe/protocol';

export const BUTTON_ID = 'browser-pip';

export const TOOLBAR_ICON = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22white%22 stroke-width=%222%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22%3E%3Crect x=%223%22 y=%224%22 width=%2218%22 height=%2216%22 rx=%222%22/%3E%3Crect x=%2212%22 y=%2211%22 width=%227%22 height=%226%22 rx=%221%22 fill=%22white%22 stroke=%22white%22/%3E%3C/svg%3E';

export const DEFAULT_CONFIG: BrowserPiPConfig = {
    allowedParentOrigins: [],
    autoOpen: true,
    buttonText: 'Картинка в картинке',
    cameraLabel: 'Камера',
    closeAutoOnReturn: true,
    disableCameraLabel: 'Выключить камеру',
    disableMicrophoneLabel: 'Выключить микрофон',
    enabled: true,
    enableCameraLabel: 'Включить камеру',
    enableMicrophoneLabel: 'Включить микрофон',
    hangupLabel: 'Завершить звонок',
    includeLocalScreenShare: true,
    lobbyLabel: 'В лобби',
    maxParticipants: 4,
    microphoneLabel: 'Микрофон',
    noActiveSpeakerLabel: 'Нет активного собеседника',
    noScreenShareLabel: 'Нет активной демонстрации',
    participantLabel: 'Участник',
    participantsLabel: 'Участников',
    returnToConferenceLabel: 'Вернуться в конференцию',
    screenShareLabel: 'Демонстрация',
    showScreenShare: true,
    showToolbarButton: true,
    waitingParticipantLabel: 'Ожидаем участника',
    windowTitle: 'PiP',
    youLabel: 'Вы'
};

function normalizeLabel(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function clampParticipants(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);

    if (!Number.isFinite(parsed)) {
        return DEFAULT_CONFIG.maxParticipants;
    }

    return Math.min(4, Math.max(1, Math.trunc(parsed)));
}

function normalizeParentOrigins(value: unknown): string[] {
    if (value === ANY_PARENT_ORIGIN || (Array.isArray(value)
            && value.some(origin => typeof origin === 'string' && origin.trim() === ANY_PARENT_ORIGIN))) {
        return [ ANY_PARENT_ORIGIN ];
    }

    return Array.isArray(value)
        ? [ ...new Set(value.map(exactWebOrigin).filter((origin): origin is string => origin !== undefined)) ]
        : [];
}

export function normalizeConfig(config?: BrowserPiPConfigInput): BrowserPiPConfig {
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

export type ToolbarButtonConfig = Pick<BrowserPiPConfig, 'buttonText' | 'showToolbarButton'>;

export function reconcileToolbarButtons(
        buttons: JitsiCustomToolbarButton[],
        config: ToolbarButtonConfig
): JitsiCustomToolbarButton[] {
    const hasPiPButton = buttons.some(button => button.id === BUTTON_ID);

    if (!config.showToolbarButton) {
        return hasPiPButton ? buttons.filter(button => button.id !== BUTTON_ID) : buttons;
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

export function syncToolbarButtonInConfig(root: JitsiGlobalConfig, config: ToolbarButtonConfig): void {
    const currentButtons = Array.isArray(root.customToolbarButtons)
        ? root.customToolbarButtons
        : [];
    const buttons = reconcileToolbarButtons(currentButtons, config);

    if (buttons !== currentButtons) {
        root.customToolbarButtons = buttons;
    }
}

/**
 * Reads the current script's settings and applies the plugin's toolbar setting.
 */
export function prepareJitsiConfig(host: JitsiHostWindow): BrowserPiPConfig {
    const root: JitsiGlobalConfig = host.config ?? {};
    const config = root.browserPip;
    const normalized = normalizeConfig({
        ...config,
        allowedParentOrigins: config && Object.prototype.hasOwnProperty.call(config, 'allowedParentOrigins')
            ? config.allowedParentOrigins
            : host.document.currentScript?.getAttribute('data-parent-origins')?.split(',')
    });

    host.config = root;
    root.browserPip = normalized;

    if (normalized.enabled) {
        syncToolbarButtonInConfig(root, normalized);
    }

    return normalized;
}
