import type { JitsiHostWindow } from '../types';
import { PLUGIN_VERSION } from '../version';

import { IframePiPHost } from './host';
import type { IframePiPAttachOptions, IFrameSdkApi } from './host';

type EmbedWindow = JitsiHostWindow & {
    JitsiBrowserPiPEmbed?: {
        attach: (api: IFrameSdkApi, options?: IframePiPAttachOptions) => IframePiPHost;
        version: string;
    };
};

const attachments = new WeakMap<HTMLIFrameElement, IframePiPHost>();

if (typeof window !== 'undefined') {
    const host = window as EmbedWindow;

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
