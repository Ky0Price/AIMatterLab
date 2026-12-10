import {createHash, verify, X509Certificate} from 'node:crypto';
import {createReadStream, readFileSync} from 'node:fs';

const publisher = new X509Certificate(readFileSync(new URL('../../contracts/update-publisher.pem', import.meta.url)));
const stable = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const digest = /^[A-Za-z0-9+/]{86}==$/;
export const setupName = version => `AIMatterLab-${version}-win-x64-setup.exe`;
export const appPayloadName = version => `AIMatterLab-${version}-win-x64-app.gz`;
export const maxBlockmap = 8 * 1024 * 1024;
export const maxAppPayload = 64 * 1024 * 1024;
export const maxReleaseManifest = 32 * 1024;
export const validReleaseVersion = value => typeof value === 'string' && stable.test(value);
export const validRuntimeAbi = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const validSha512 = value => typeof value === 'string' && digest.test(value);
export const publisherThumbprint = publisher.fingerprint.replaceAll(':','');

export function newerRelease(version, current) {
  if (!stable.test(version)) throw Error('Invalid release version');
  const [base, prerelease] = current.split('-');
  if (!stable.test(base)) throw Error('Invalid installed version');
  const next = version.split('.').map(Number), previous = base.split('.').map(Number);
  const different = next.findIndex((value, i) => value !== previous[i]);
  return different === -1 ? Boolean(prerelease) : next[different] > previous[different];
}

// Sign a fixed set of typed fields, independently of YAML whitespace and field order.
export function signingPayload(info) {
  const file = info.files?.[0], map = info.blockMap;
  const validSize = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max;
  if (!stable.test(info.version) || info.files?.length !== 1 || file?.url !== setupName(info.version) ||
      !validSize(file.size, 2 ** 31) || !digest.test(file.sha512) || !validSize(map?.size, maxBlockmap) ||
      !digest.test(map.sha512) || info.path !== file.url || info.sha512 !== file.sha512) throw Error('Invalid Windows release manifest');
  return Buffer.from(JSON.stringify(['AIMatterLab Windows x64 v1', info.version, file.url, file.size, file.sha512, map.size, map.sha512]));
}

// The extension is bound to the verified NSIS release. Older clients still verify v1.
export function appPayloadSigningPayload(info) {
  const {runtimeAbiVersion, appPayload} = info;
  if (!validRuntimeAbi(runtimeAbiVersion) || appPayload?.url !== appPayloadName(info.version) ||
      !Number.isSafeInteger(appPayload.size) || appPayload.size < 1 || appPayload.size > maxAppPayload ||
      !validSha512(appPayload.sha512)) throw Error('Invalid application payload metadata');
  return Buffer.from(JSON.stringify(['AIMatterLab application payload v1', signingPayload(info).toString('utf8'),
    runtimeAbiVersion, appPayload.url, appPayload.size, appPayload.sha512]));
}

export function workerNoticeSigningPayload(info){
  if(typeof info.workerCompatibility!=='string'||!info.workerCompatibility.trim()||
      info.workerCompatibility.length>2048||/[\x00-\x1f\x7f]/.test(info.workerCompatibility))
    throw Error('Invalid worker compatibility notice');
  return Buffer.from(JSON.stringify(['AIMatterLab worker compatibility v1',signingPayload(info).toString('utf8'),info.workerCompatibility]));
}

export function validateDesktopCompatibility(entries, target) {
  if (!Array.isArray(entries) || entries.length > 16) throw Error('Invalid desktop compatibility notices');
  const ids = new Set();
  return entries.map(entry => {
    const {id,introducedIn,zh,en} = entry ?? {};
    if (Object.keys(entry ?? {}).sort().join(',') !== 'en,id,introducedIn,zh' ||
        typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id) || ids.has(id) ||
        !validReleaseVersion(introducedIn) || newerRelease(introducedIn,target) ||
        [zh,en].some(text=>typeof text!=='string'||!text.trim()||text.length>512||/[\x00-\x1f\x7f]/.test(text)))
      throw Error('Invalid desktop compatibility notice');
    ids.add(id);
    return {id,introducedIn,zh,en};
  });
}

export function desktopNoticeSigningPayload(info) {
  const entries=validateDesktopCompatibility(info.desktopCompatibility,info.version);
  return Buffer.from(JSON.stringify(['AIMatterLab desktop compatibility v1',signingPayload(info).toString('utf8'),entries]));
}

export function applicableDesktopNotices(info, currentVersion) {
  return validateDesktopCompatibility(info.desktopCompatibility ?? [],info.version).filter(entry=>newerRelease(entry.introducedIn,currentVersion));
}

export function readSignedRelease(bytes, publicKey = publisher.publicKey) {
  if (Buffer.byteLength(bytes) > maxReleaseManifest) throw Error('Release manifest is too large');
  const info = JSON.parse(bytes.toString('utf8'));
  if (typeof info.signature !== 'string' || !verify('sha256', signingPayload(info), publicKey, Buffer.from(info.signature,'base64'))) throw Error('Release signature verification failed');
  const {runtimeAbiVersion, appPayload, appPayloadSignature,workerCompatibility,workerCompatibilitySignature,
    desktopCompatibility,desktopCompatibilitySignature,...installer} = info;
  if (desktopCompatibility!==undefined||desktopCompatibilitySignature!==undefined) {
    if (typeof desktopCompatibilitySignature!=='string'||
        !verify('sha256',desktopNoticeSigningPayload(info),publicKey,Buffer.from(desktopCompatibilitySignature,'base64')))
      throw Error('Desktop compatibility notice signature verification failed');
    Object.assign(installer,{desktopCompatibility:validateDesktopCompatibility(desktopCompatibility,info.version),desktopCompatibilitySignature});
  }
  if(workerCompatibility!==undefined||workerCompatibilitySignature!==undefined){
    if(typeof workerCompatibilitySignature!=='string'||
       !verify('sha256',workerNoticeSigningPayload(info),publicKey,Buffer.from(workerCompatibilitySignature,'base64')))
      throw Error('Worker compatibility notice signature verification failed');
    Object.assign(installer,{workerCompatibility,workerCompatibilitySignature});
  }
  try {
    if (typeof appPayloadSignature === 'string' &&
        verify('sha256', appPayloadSigningPayload(info), publicKey, Buffer.from(appPayloadSignature,'base64'))) {
      const {url, size, sha512} = appPayload;
      return {...installer, runtimeAbiVersion, appPayload:{url,size,sha512}, appPayloadSignature};
    }
  } catch { /* An invalid optional extension can only disable the application payload. */ }
  return installer;
}

export async function fileDigest(file, algorithm = 'sha512', encoding = 'base64') {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest(encoding);
}
