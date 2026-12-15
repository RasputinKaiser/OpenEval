import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.pages-dist');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Pages requires a stable package version');
function countCases(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .reduce(
      (n, entry) =>
        n +
        (entry.isDirectory()
          ? countCases(path.join(dir, entry.name))
          : entry.name.endsWith('.case.json')
            ? 1
            : 0),
      0,
    );
}
fs.mkdirSync(out, { recursive: true });
// Only these public website files are published; never package the checkout or runtime data.
for (const name of ['index.html', '404.html', 'styles.css', 'site.js', 'tour.mjs', 'social.svg']) {
  const content = fs
    .readFileSync(path.join(root, 'site', name), 'utf8')
    .replaceAll('{{VERSION}}', version)
    .replaceAll('{{CASE_COUNT}}', String(countCases(path.join(root, 'cases'))));
  if (/\{\{[A-Z_]+\}\}/.test(content)) throw new Error(`Unresolved template in ${name}`);
  fs.writeFileSync(path.join(out, name), content);
}
for (const name of ['social.png', 'OpenEval-One.jpg', 'OpenEval-One.mp4', 'OpenEval-Glass.jpg', 'OpenEval-Glass.mp4']) {
  fs.copyFileSync(path.join(root, 'site', name), path.join(out, name));
}
fs.copyFileSync(path.join(root, 'public/icon.svg'), path.join(out, 'icon.svg'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
fs.writeFileSync(
  path.join(out, 'robots.txt'),
  'User-agent: *\nAllow: /\nSitemap: https://rasputinkaiser.github.io/OpenEval/sitemap.xml\n',
);
fs.writeFileSync(
  path.join(out, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://rasputinkaiser.github.io/OpenEval/</loc></url></urlset>\n',
);
console.log(`Built OpenEval ${version} project site (${countCases(path.join(root, 'cases'))} cases).`);

const demos = ['map-route-planner-v2.html', 'kinetic-marble-lab.html', 'firefly-garden.html'];
fs.mkdirSync(path.join(out, 'demos'), { recursive: true });
for (const name of demos) {
  const original = fs.readFileSync(path.join(root, 'cases/visual-code/reference', name), 'utf8');
  // Use the real scene as a poster. Loading the page never starts a simulation.
  const illustration = original.match(/<svg id="landscape"[\s\S]*?<\/svg>/)?.[0];
  if (!illustration) throw new Error('Missing demo poster in ' + name);
  const poster = illustration.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  fs.writeFileSync(path.join(out, 'demos', name.replace('.html', '.svg')), poster);
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`;
  const protectedDocument = original.replace(/(<html[^>]*>)/i, '$1' + policy);
  if (protectedDocument === original) throw new Error(`Missing HTML root in demo ${name}`);
  fs.writeFileSync(path.join(out, 'demos', name), protectedDocument);
}

// Version the entry script and its data together, including on Pages subpaths.
const script = path.join(out, 'site.js');
const tourRevision = createHash('sha256').update(fs.readFileSync(path.join(out, 'tour.mjs'))).digest('hex').slice(0, 12);
fs.writeFileSync(script, fs.readFileSync(script, 'utf8').replace("'./tour.mjs'", "'./tour.mjs?v=" + tourRevision + "'"));

const assetRevision = createHash('sha256')
  .update(fs.readFileSync(path.join(out, 'styles.css')))
  .update(fs.readFileSync(path.join(out, 'site.js')))
  .digest('hex')
  .slice(0, 12);
for (const name of ['index.html', '404.html']) {
  const page = path.join(out, name);
  const html = fs
    .readFileSync(page, 'utf8')
    .replace(/(href="(?:\/OpenEval\/)?styles\.css)"/g, `$1?v=${assetRevision}"`)
    .replace('src="site.js"', `src="site.js?v=${assetRevision}"`);
  fs.writeFileSync(page, html);
}

fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
for (const name of [
  'collection-overview.png',
  'model-analytics.png',
  'Collection.jpg',
  'Telemetry.jpg',
  'Transcript.jpg',
  'Replay.jpg',
]) {
  fs.copyFileSync(path.join(root, 'media/screenshots', name), path.join(out, 'screenshots', name));
}

fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
for (const name of ['manrope.woff2', 'fraunces.woff2', 'manrope-OFL.txt', 'fraunces-OFL.txt']) {
  fs.copyFileSync(path.join(root, 'site/fonts', name), path.join(out, 'fonts', name));
}
