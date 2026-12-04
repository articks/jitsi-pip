import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageMetadata = JSON.parse(await readFile(resolve(projectRoot, 'package.json'), 'utf8'));
const versionSource = await readFile(resolve(projectRoot, 'src/version.ts'), 'utf8');
const failures = [];
const bundles = [
    { filename: 'jitsi-meet-pip.js', marker: 'JitsiBrowserPiP', maximumSize: 200_000 },
    { filename: 'jitsi-meet-pip.min.js', marker: 'JitsiBrowserPiP', maximumSize: 100_000 },
    { filename: 'jitsi-meet-pip-embed.js', marker: 'JitsiBrowserPiPEmbed', maximumSize: 200_000 },
    { filename: 'jitsi-meet-pip-embed.min.js', marker: 'JitsiBrowserPiPEmbed', maximumSize: 100_000 }
];
const sizes = new Map();

for (const { filename, marker, maximumSize } of bundles) {
    const bundlePath = resolve(projectRoot, 'dist', filename);
    const bundle = await readFile(bundlePath, 'utf8');
    const metadata = await stat(bundlePath);

    sizes.set(filename, metadata.size);

    if (!bundle.includes(marker)) {
        failures.push(`${filename}: public global API marker is missing`);
    }
    if (!bundle.includes(`Jitsi Meet Browser PiP v${packageMetadata.version}`)
            || !bundle.includes(packageMetadata.version)) {
        failures.push(`${filename}: package version ${packageMetadata.version} is missing`);
    }
    if (!bundle.includes('Copyright (c) 2026 Dmitry Karasev <articks@gmail.com>')
            || !bundle.includes('Permission is hereby granted, free of charge')) {
        failures.push(`${filename}: MIT copyright and permission notice is missing`);
    }
    if (/\b(?:import|export)\s+(?:["'{*]|from\b)/u.test(bundle)) {
        failures.push(`${filename}: bundle still contains an ESM import/export`);
    }
    if (/\brequire\s*\(/u.test(bundle)) {
        failures.push(`${filename}: bundle contains a CommonJS require call`);
    }
    if (metadata.size > maximumSize) {
        failures.push(`${filename}: bundle is unexpectedly large: ${metadata.size} bytes`);
    }
}

if (!versionSource.includes(`PLUGIN_VERSION = '${packageMetadata.version}'`)) {
    failures.push(`src/version.ts: PLUGIN_VERSION does not match package version ${packageMetadata.version}`);
}

for (const name of [ 'jitsi-meet-pip', 'jitsi-meet-pip-embed' ]) {
    if (sizes.get(`${name}.js`) <= sizes.get(`${name}.min.js`)) {
        failures.push(`${name}: unminified bundle must be larger than the minified bundle`);
    }
}

if (failures.length) {
    throw new Error(`Distribution check failed:\n- ${failures.join('\n- ')}`);
}

console.log(`Distribution OK: ${bundles.map(({ filename }) => `${filename} ${sizes.get(filename)} bytes`).join(', ')}`);
