import { describe, expect, it, vi } from 'vitest';

import { BUTTON_ID, normalizeConfig, prepareJitsiConfig } from '../src/config';
import type { JitsiHostWindow } from '../src/types';

describe('configuration', () => {
    it('normalizes values and caps participant count at four', () => {
        expect(normalizeConfig({ maxParticipants: 99 })).toMatchObject({ maxParticipants: 4 });
        expect(normalizeConfig({ maxParticipants: 0 })).toMatchObject({ maxParticipants: 1 });
        expect(normalizeConfig({ buttonText: '  PiP  ' })).toMatchObject({ buttonText: 'PiP' });
        expect(normalizeConfig({ lobbyLabel: '  Ожидают  ', participantsLabel: '  Всего  ' }))
            .toMatchObject({ lobbyLabel: 'Ожидают', participantsLabel: 'Всего' });
        expect(normalizeConfig({ lobbyLabel: ' ', participantsLabel: '' }))
            .toMatchObject({ lobbyLabel: 'В лобби', participantsLabel: 'Участников' });
        expect(normalizeConfig()).toMatchObject({
            cameraLabel: 'Камера',
            includeLocalScreenShare: true,
            lobbyLabel: 'В лобби',
            microphoneLabel: 'Микрофон',
            participantsLabel: 'Участников',
            showScreenShare: true,
            showToolbarButton: true,
            windowTitle: 'PiP'
        });
    });

    it('normalizes every configurable interface label', () => {
        const translatedLabels = {
            buttonText: '  Picture in picture  ',
            cameraLabel: '  Camera  ',
            disableCameraLabel: '  Turn camera off  ',
            disableMicrophoneLabel: '  Mute  ',
            enableCameraLabel: '  Turn camera on  ',
            enableMicrophoneLabel: '  Unmute  ',
            hangupLabel: '  Leave  ',
            lobbyLabel: '  In lobby  ',
            microphoneLabel: '  Microphone  ',
            noActiveSpeakerLabel: '  No active speaker  ',
            noScreenShareLabel: '  No active screen share  ',
            participantLabel: '  Participant  ',
            participantsLabel: '  Participants  ',
            returnToConferenceLabel: '  Return to meeting  ',
            screenShareLabel: '  Screen share  ',
            waitingParticipantLabel: '  Waiting for participant  ',
            windowTitle: '  Meeting PiP  ',
            youLabel: '  You  '
        };

        expect(normalizeConfig(translatedLabels)).toMatchObject(
            Object.fromEntries(Object.entries(translatedLabels)
                .map(([ key, value ]) => [ key, value.trim() ]))
        );
        expect(normalizeConfig({ hangupLabel: ' ', windowTitle: '' })).toMatchObject({
            hangupLabel: 'Завершить звонок',
            windowTitle: 'PiP'
        });
    });

    it('normalizes exact HTTPS or loopback origins for the iframe adapter', () => {
        expect(normalizeConfig().allowedParentOrigins).toEqual([]);
        expect(normalizeConfig({
            allowedParentOrigins: [
                'https://portal.example.com/',
                'https://portal.example.com',
                'https://test.example.com:8443',
                'http://127.0.0.1:4173',
                'http://portal.example.com',
                'https://portal.example.com/path',
                'https://user@portal.example.com',
                'null'
            ]
        }).allowedParentOrigins).toEqual([
            'https://portal.example.com',
            'https://test.example.com:8443',
            'http://127.0.0.1:4173'
        ]);
    });

    it('requires an explicit wildcard and supports the string and array forms', () => {
        expect(normalizeConfig().allowedParentOrigins).toEqual([]);
        expect(normalizeConfig({ allowedParentOrigins: '*' }).allowedParentOrigins).toEqual([ '*' ]);
        expect(normalizeConfig({ allowedParentOrigins: [ 'https://portal.example.com', '*' ] }).allowedParentOrigins)
            .toEqual([ '*' ]);
    });

    it('reads data-parent-origins from the running script when the JS config does not specify origins', () => {
        const host = window as unknown as JitsiHostWindow;
        const script = document.createElement('script');
        const currentScript = vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);

        try {
            script.setAttribute('data-parent-origins', 'https://portal.example.com, http://127.0.0.1:4173, http://example.com');
            host.config = { browserPip: { autoOpen: false } };
            expect(prepareJitsiConfig(host)).toMatchObject({
                allowedParentOrigins: [ 'https://portal.example.com', 'http://127.0.0.1:4173' ],
                autoOpen: false
            });

            script.setAttribute('data-parent-origins', '*');
            host.config = {};
            expect(prepareJitsiConfig(host).allowedParentOrigins).toEqual([ '*' ]);

            host.config = { browserPip: { allowedParentOrigins: [ 'https://portal.example.net' ] } };
            expect(prepareJitsiConfig(host).allowedParentOrigins).toEqual([ 'https://portal.example.net' ]);

            host.config = { browserPip: { allowedParentOrigins: [] } };
            expect(prepareJitsiConfig(host).allowedParentOrigins).toEqual([]);

            host.config = { browserPip: { allowedParentOrigins: undefined } };
            expect(prepareJitsiConfig(host).allowedParentOrigins).toEqual([]);
        } finally {
            currentScript.mockRestore();
        }
    });

    it('preserves existing custom buttons and adds its button once', () => {
        const host = window as unknown as JitsiHostWindow;

        host.config = {
            customToolbarButtons: [ { icon: '/custom.svg', id: 'custom', text: 'Custom' } ]
        };

        prepareJitsiConfig(host);
        prepareJitsiConfig(host);

        expect(host.config.customToolbarButtons?.map(button => button.id)).toEqual([ 'custom', BUTTON_ID ]);
    });

    it('does not add a button when disabled', () => {
        const host = window as unknown as JitsiHostWindow;

        host.config = { browserPip: { enabled: false } };
        const config = prepareJitsiConfig(host);

        expect(config.enabled).toBe(false);
        expect(host.config.customToolbarButtons).toBeUndefined();
    });

    it('hides only the PiP toolbar button without disabling the plugin', () => {
        const host = window as unknown as JitsiHostWindow;
        const customButton = { icon: '/custom.svg', id: 'custom', text: 'Custom' };

        host.config = {
            browserPip: { showToolbarButton: false },
            customToolbarButtons: [ customButton, { icon: '/pip.svg', id: BUTTON_ID, text: 'PiP' } ],
            toolbarButtons: [ 'microphone', 'camera' ]
        };

        expect(prepareJitsiConfig(host)).toMatchObject({ autoOpen: true, enabled: true, showToolbarButton: false });
        expect(host.config.customToolbarButtons).toEqual([ customButton ]);
        expect(host.config.toolbarButtons).toEqual([ 'microphone', 'camera' ]);

        const remainingButtons = host.config.customToolbarButtons;

        prepareJitsiConfig(host);
        expect(host.config.customToolbarButtons).toBe(remainingButtons);
    });
});
