import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error(
    'This helper installs portable Java 21 for Windows x64. Use a system JDK 21+ on other platforms.',
  );
}
const destination = new URL('../.tools/java/', import.meta.url);
const archive = new URL('../.tools/java.zip', import.meta.url);
await mkdir(destination, { recursive: true });
const metadata = await fetch(
  'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse',
  { signal: AbortSignal.timeout(30000) },
);
if (!metadata.ok) throw new Error(`Java metadata: HTTP ${metadata.status}`);
const release = (await metadata.json())[0];
const asset = release.binary.package;
const url = new URL(asset.link);
if (
  url.hostname !== 'github.com' ||
  !url.pathname.startsWith('/adoptium/temurin21-binaries/releases/download/')
)
  throw new Error('Unexpected Java download origin');
console.log(`Downloading portable Temurin ${release.version.semver}...`);
const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
if (!response.ok) throw new Error(`Java archive: HTTP ${response.status}`);
const data = new Uint8Array(await response.arrayBuffer());
if (createHash('sha256').update(data).digest('hex') !== asset.checksum)
  throw new Error('Java archive checksum mismatch');
await writeFile(archive, data);
const entries = execFileSync('tar.exe', ['-tf', fileURLToPath(archive)], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean);
if (entries.some((entry) => /(^[/\\]|^[A-Za-z]:|(^|[/\\])\.\.([/\\]|$))/.test(entry)))
  throw new Error('Unsafe Java archive path');
execFileSync('tar.exe', ['-xf', fileURLToPath(archive), '-C', fileURLToPath(destination)]);
await writeFile(
  new URL('../.tools/java-source.json', import.meta.url),
  JSON.stringify(
    { version: release.version.semver, url: asset.link, sha256: asset.checksum },
    null,
    2,
  ),
);
console.log('Portable Java installed under .tools/java; system settings unchanged.');
