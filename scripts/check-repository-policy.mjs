import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const runtimeDirectories = [
  '.studio', 'release', 'validation/local', 'review-artifacts', 'custom-cv-library',
];
const privatePaths = [
  ...runtimeDirectories.map(directory => directory + '/'),
  '.env', '.env.local', 'backend/worker/.env', 'backend/worker/.env.local',
];
const publicExample = '.env.example';
const privateDotenv = [
  { name: '.env', declarations: ['.env', '.env*'] },
  { name: '.env.*', declarations: ['.env.*', '.env*'] },
];

function git(root, args, input) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input, windowsHide: true });
  if (result.error) throw result.error;
  const noMatch = args[0] === 'check-ignore' && result.status === 1;
  if (result.status !== 0 && !noMatch) throw Error(`Git ${args[0]} failed.`);
  return result.stdout.split('\0').filter(Boolean);
}

function canonicalIgnorePattern(pattern) {
  // These spellings have the same basename coverage under Git's pattern rules.
  return pattern.replace(/^\/?(?:\*\*\/)+/, '')
    .replace(/\\([.\w-])|\[([.\w-])\]/g, (_match, escaped, quoted) => escaped ?? quoted)
    .replace(/^(\.env\.?)\*+$/, '$1*');
}

function possibleDotenvException(pattern, name) {
  const basename = pattern.replace(/\/$/, '').split('/').at(-1);
  if (basename === publicExample) return false;
  const literalPrefix = basename.split(/[?*\[\\]/, 1)[0];
  const namePrefix = name.replace(/\*$/, '');
  if (literalPrefix === basename) {
    return name.endsWith('*') ? basename.startsWith(namePrefix) : basename === name;
  }
  if (name.endsWith('*')) return namePrefix.startsWith(literalPrefix) || literalPrefix.startsWith(namePrefix);
  const literalSuffix = basename.split(/[?*\[\]\\]/).at(-1);
  return name.startsWith(literalPrefix) && name.endsWith(literalSuffix);
}

function insideIgnoredDirectory(root, file, pattern) {
  const components = pattern.replace(/^\//, '').split('/').slice(0, -1);
  const firstWildcard = components.findIndex(component => /[?*\[\\]/.test(component));
  const fixed = firstWildcard === -1 ? components : components.slice(0, firstWildcard);
  const directory = path.posix.join(path.posix.dirname(file), ...fixed);
  return directory !== '.' && git(root, ['check-ignore', '--no-index', '--stdin', '-z'], directory + '/\0').length > 0;
}

function checkDotenvDeclarations(root) {
  const files = new Set(['.gitignore', ...git(root, ['ls-files', '--cached', '--others',
    '--exclude-standard', '-z', '--', ':(glob)**/.gitignore'])]);
  for (const file of files) {
    const absolute = path.join(root, file);
    const patterns = existsSync(absolute) && lstatSync(absolute).isFile()
      ? readFileSync(absolute, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.replace(/ +$/, ''))
      : [];
    const canonical = patterns.map(canonicalIgnorePattern);
    for (const { name, declarations } of privateDotenv) {
      const protection = canonical.findLastIndex(pattern => declarations.includes(pattern));
      if (file === '.gitignore' && protection === -1) {
        throw Error(`Declare a Git ignore rule for ${name} at every directory depth.`);
      }
      for (const [index, pattern] of patterns.entries()) {
        if (index <= protection || !pattern.startsWith('!')) continue;
        const exception = canonicalIgnorePattern(pattern.slice(1));
        if (possibleDotenvException(exception, name) && !patterns.slice(index + 1).includes(pattern.slice(1)) &&
            !insideIgnoredDirectory(root, file, pattern.slice(1))) {
          throw Error(`A Git ignore exception can expose ${name}. Keep the public .env.example exception.`);
        }
      }
    }
  }
}

function checkRuntimePaths(root) {
  const publicExamples = [publicExample, 'backend/worker/' + publicExample];
  const probes = [...privatePaths, ...publicExamples].join('\0') + '\0';
  const matches = git(root, ['check-ignore', '--verbose', '--no-index', '--stdin', '-z'], probes);
  const ignored = new Map();
  for (let index = 0; index < matches.length; index += 4) {
    const [source, , pattern, file] = matches.slice(index, index + 4);
    if (!pattern.startsWith('!')) ignored.set(file, source);
  }
  const missing = privatePaths.filter(file => {
    const source = ignored.get(file);
    return !source || path.isAbsolute(source) || path.posix.basename(source) !== '.gitignore';
  });
  if (missing.length) throw Error(`Git must ignore private runtime paths: ${missing.join(', ')}.`);
  if (publicExamples.some(file => ignored.has(file))) throw Error(`Keep ${publicExample} available for public placeholders.`);
  checkDotenvDeclarations(root);

  const tracked = new Set(git(root, ['ls-files', '--cached', '-z', '--',
    ...runtimeDirectories.flatMap(directory => [`:(literal,icase)${directory}`, `:(glob,icase)${directory}/**`]),
    ':(glob,icase)**/.env', ':(glob,icase)**/.env.*', ':(glob,icase)**/.env/**', ':(glob,icase)**/.env.*/**',
    ':(exclude,glob,icase)**/.env.example',
  ]));
  // Private filenames may carry task details. Report the count without logging paths or contents.
  if (tracked.size) {
    throw Error(`Git indexes ${tracked.size} private runtime path(s). Inspect the index locally before committing.`);
  }
}

const releaseVersionSyntax = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`;
const releaseVersionPattern = new RegExp(`^${releaseVersionSyntax}$`);
const titleVersionPattern = new RegExp(`(?<![\\w.+-])v?(${releaseVersionSyntax})(?![\\w.+-])`);

function matchesLinkedReleaseRecord(markdown, version, tag) {
  const title = markdown.match(/^#[ \t]+([^\r\n]+)/m)?.[1];
  const titleVersion = title?.match(titleVersionPattern)?.[1];
  if (titleVersion) return titleVersion === version;

  // The historical setup guide records its preview version in the installer validation table.
  const installerRecords = markdown.matchAll(/^\|[ \t]*(?:passed|failed|blocked|not_run)[ \t]*\|[^|\r\n]*安装版[ \t]+`([^`\r\n]+)`[^|\r\n]*\|/gm);
  return [...installerRecords].some(([, installedVersion]) => installedVersion === version || installedVersion === tag);
}

function checkReleaseMetadata(root, tag) {
  const read = file => readFileSync(path.join(root, file), 'utf8');
  const app = JSON.parse(read('package.json'));
  const manifest = JSON.parse(read('installation/manifest.json'));
  const version = app.version;
  if (typeof version !== 'string' || !releaseVersionPattern.test(version)) {
    throw Error('package.json must declare a release version.');
  }
  if (tag !== 'v' + version) throw Error(`The release tag must match package.json (expected v${version}).`);
  if (app.build?.directories?.output !== 'release/' + tag ||
      manifest.version !== version || manifest.release_revision !== tag || manifest.source_ref !== 'refs/tags/' + tag) {
    throw Error('Align the package output directory and installation manifest with the release tag.');
  }

  const sections = read('CHANGELOG.md').split(/^##[ \t]+/m).slice(1);
  const entry = sections.find(section => [version, tag].includes(section.split(/\r?\n/, 1)[0].trim()));
  if (!entry) {
    throw Error(`CHANGELOG.md needs a section for ${version}.`);
  }
  const versionRecord = `docs/releases/aimatterlab-${version}.md`;
  if (existsSync(path.join(root, versionRecord)) && read(versionRecord).trim()) return;

  const links = [...entry.matchAll(/\]\((?:\.\/)?(docs\/releases\/[^/\\\s#?)]+\.md)(?:#[^\s)]*)?\)/g)]
    .map(([, file]) => file).filter(file => file !== 'docs/releases/README.md');
  if (!links.some(file => existsSync(path.join(root, file)) && matchesLinkedReleaseRecord(read(file), version, tag))) {
    throw Error(`Write the release record at ${versionRecord} or link a record for ${version} from this CHANGELOG.md section.`);
  }
}

export function checkRepositoryPolicy(root, { tag } = {}) {
  checkRuntimePaths(root);
  if (tag !== undefined) checkReleaseMetadata(root, tag);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [argument, ...extra] = process.argv.slice(2);
    if (extra.length || (argument !== undefined && !argument.startsWith('--tag='))) {
      throw Error('Usage: node scripts/check-repository-policy.mjs [--tag=vX.Y.Z]');
    }
    const tag = argument?.slice('--tag='.length);
    checkRepositoryPolicy(fileURLToPath(new URL('../', import.meta.url)), { tag });
    console.log('REPOSITORY_RUNTIME_PATHS_OK');
    if (tag) console.log('REPOSITORY_RELEASE_METADATA_OK ' + tag);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
