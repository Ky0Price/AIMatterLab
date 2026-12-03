import {readdirSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root = new URL('../../frontend/', import.meta.url);
const sources = new Map();

for (const file of readdirSync(root, {recursive:true, withFileTypes:true})) {
 if (!file.isFile() || !/\.(?:mjs|ts|tsx)$/.test(file.name)) continue;
 const files = sources.get(file.name) ?? [];
 files.push(path.join(file.parentPath, file.name));
 sources.set(file.name, files);
}

export function frontendSource(name) {
 const files = sources.get(name);
 if (!files) throw Error('Unknown frontend source '+name);
 if (files.length !== 1) throw Error('Ambiguous frontend source '+name);
 return pathToFileURL(files[0]);
}
