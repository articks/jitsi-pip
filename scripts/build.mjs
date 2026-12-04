import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageMetadata = JSON.parse(await readFile(resolve(projectRoot, 'package.json'), 'utf8'));
const licenseText = await readFile(resolve(projectRoot, 'LICENSE'), 'utf8');
const legalBanner = [
    `Jitsi Meet Browser PiP v${packageMetadata.version}`,
    'https://github.com/articks/jitsi-pip',
    '',
    ...licenseText.trim().split('\n')
].map(line => line ? ` * ${line}` : ' *')
    .join('\n');
const debug = process.argv.includes('--debug');
const distDirectory = resolve(projectRoot, 'dist');
const entries = [
    { entry: 'src/index.ts', name: 'jitsi-meet-pip' },
    { entry: 'src/iframe/index.ts', name: 'jitsi-meet-pip-embed' }
];

await mkdir(distDirectory, { recursive: true });

for (const { entry, name } of entries) {
    if (!debug) {
        await rm(resolve(distDirectory, `${name}.js.map`), { force: true });
    }

    for (const minify of debug ? [ false ] : [ false, true ]) {
        const outfile = resolve(distDirectory, `${name}${minify ? '.min' : ''}.js`);

        await build({
            banner: {
                js: `/*!\n${legalBanner}\n */`
            },
            bundle: true,
            entryPoints: [ resolve(projectRoot, entry) ],
            format: 'iife',
            legalComments: 'none',
            minify,
            outfile,
            platform: 'browser',
            sourcemap: debug,
            target: [ 'chrome120', 'edge120', 'firefox115', 'safari16' ],
            treeShaking: true
        });

        console.log(`Built ${outfile}`);
    }
}
