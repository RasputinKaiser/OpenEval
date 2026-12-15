import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.pages-dist');
const allowed = [
  'fonts',
  'OpenEval-Glass.jpg',
  'OpenEval-Glass.mp4',
  'tour.mjs',
  'OpenEval-One.jpg',
  'OpenEval-One.mp4',
  'screenshots',
  'demos',
  '.nojekyll',
  '404.html',
  'icon.svg',
  'index.html',
  'robots.txt',
  'site.js',
  'sitemap.xml',
  'social.svg',
  'social.png',
  'styles.css',
];
assert.deepEqual(fs.readdirSync(out).sort(), allowed.sort(), 'Only public website assets may be deployed');
const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
const content = html.replace(/\s+/g, ' ');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
assert.equal(new Set(ids).size, ids.length, 'IDs must be unique');
for (const [, target] of html.matchAll(/(?:href|src|poster)="([^"]+)"/g)) {
  if (target.startsWith('#')) {
    if (target.length > 1) assert.ok(ids.includes(target.slice(1)), `Missing anchor ${target}`);
    continue;
  }
  if (/^https:\/\//.test(target)) {
    const url = new URL(target);
    if (url.hostname === 'github.com' && url.pathname.includes('/blob/')) {
      const parts = url.pathname.split('/');
      const file = parts.slice(5).join('/');
      assert.ok(fs.existsSync(path.join(root, file)), `Missing documentation ${file}`);
    }
    continue;
  }
  if (target.startsWith('mailto:')) {
    assert.equal(
      target,
      'mailto:rasputinkaiser@artificiallexicon.com',
      'Project email links must use the dedicated contact address',
    );
    continue;
  }
  assert.ok(fs.existsSync(path.join(out, target.split('?')[0])), `Missing local asset ${target}`);
}
assert.ok(
  html.includes('href="mailto:rasputinkaiser@artificiallexicon.com"'),
  'The project contact must be available without JavaScript',
);
assert.ok(!html.includes('{{'), 'No unresolved placeholders');
assert.ok(
  html.includes('EXAMPLE DATA') && content.includes('not a benchmark result'),
  'Illustration provenance must be explicit',
);
assert.ok(html.includes('id="install-command"'), 'Install commands must be available without JavaScript');
console.log(
  `Pages checks passed: ${allowed.length} allowlisted entries, links, anchors, release substitutions, example provenance.`,
);

const demoNames = ['firefly-garden', 'kinetic-marble-lab', 'map-route-planner-v2'];
const demoRoot = path.join(out, 'demos');
assert.deepEqual(
  fs.readdirSync(demoRoot).sort(),
  demoNames.flatMap((id) => [id + '.html', id + '.svg']).sort(),
);
for (const id of demoNames) {
  const name = id + '.html';
  const poster = fs.readFileSync(path.join(demoRoot, id + '.svg'), 'utf8');
  assert.match(poster, /id="landscape"/);
  assert.doesNotMatch(poster, /<script|<foreignObject|\son\w+=|href="(?!#)/i);
  assert.ok(fs.existsSync(path.join(root, 'cases/visual-code', 'visual-' + id + '.case.json')));
  const demo = fs.readFileSync(path.join(out, 'demos', name), 'utf8');
  assert.ok(demo.includes('Content-Security-Policy'), 'Reference demos require a network-restricting policy');
  assert.ok(demo.includes("connect-src 'none'"), 'Demo network requests must be blocked');
}
console.log('Reference demo allowlist and network policies passed.');

assert.deepEqual(
  fs.readdirSync(path.join(out, 'screenshots')).sort(),
  [
    'collection-overview.png',
    'model-analytics.png',
    'Collection.jpg',
    'Telemetry.jpg',
    'Transcript.jpg',
    'Replay.jpg',
  ].sort(),
);
for (const name of fs.readdirSync(path.join(out, 'screenshots'))) {
  assert.deepEqual(
    fs.readFileSync(path.join(out, 'screenshots', name)),
    fs.readFileSync(path.join(root, 'media/screenshots', name)),
    'Published screenshot must match reviewed original',
  );
}
console.log('Reviewed screenshot allowlist and original-byte parity passed.');

for (const name of fs.readdirSync(path.join(out, 'screenshots'))) {
  if (!name.endsWith('.png')) continue;
  const png = fs.readFileSync(path.join(out, 'screenshots', name));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString();
    assert.ok(
      !['tEXt', 'zTXt', 'iTXt', 'eXIf'].includes(type),
      'Screenshot must not publish text or EXIF metadata',
    );
    offset += length + 12;
    assert.ok(offset <= png.length, 'PNG chunks must be intact');
  }
}
console.log('Screenshot metadata privacy checks passed.');

const reviewed = {
  'OpenEval-Glass.mp4': 'a47f3234f2fcef462e1f7b947ee3be5e7e36e0ca03b67bc2a96874579e6326bf',
  'OpenEval-Glass.jpg': '4477ebbd167c5bd77f2328105b16438db260114407a0b0a73147153b4fcd8557',
  'screenshots/Collection.jpg': '88976216aa8eb47f73bca0fbd9a698cf7d59b2fb369b9ffae669d19b1028a607',
  'screenshots/Replay.jpg': 'ef549296e59227b1325c3fd7a3cf44e89c387ba35eb741776922176a7fcf009f',
  'screenshots/Telemetry.jpg': 'b2e02fc6fc1668bcf1fd911966748fcd3c63e8847aa5c6c2405a06b2aad4e05c',
  'screenshots/Transcript.jpg': 'b0ab8f1f6ae67e0a02a28ecec861ef9f9675ed575cdb4e16f8988530fa9e2272',
  'OpenEval-One.mp4': '7af4ddb6083f451b243acb711031c0fe3e54e441c1b88e191f71585181387e3b',
  'OpenEval-One.jpg': '8a008078af44380ada044464dcffa2a0029ec508f3354ce7623886703d66831d',
};
for (const [file, expected] of Object.entries(reviewed)) {
  const hash = createHash('sha256')
    .update(fs.readFileSync(path.join(out, file)))
    .digest('hex');
  assert.equal(hash, expected, 'Unexpected change to reviewed release media');
}
const film = html.match(/<video\b[^>]*>/)?.[0] || '';
assert.match(film, /controls/);
assert.match(film, /preload="none"/);
assert.doesNotMatch(film, /autoplay/);
assert.match(film, /poster="OpenEval-Glass\.jpg"/);
assert.match(html, /<source src="OpenEval-Glass\.mp4" type="video\/mp4"\s*\/?>/);
assert.ok(html.includes('href="OpenEval-One.mp4"'), 'Keep the previous film accessible');
const chapters = [...html.matchAll(/data-seek="([\d.]+)"><span>00:(\d+)<\/span>/g)];
assert.ok(html.includes('0:52'));
assert.deepEqual(chapters.map(m => Number(m[1])), [0, 9.5, 12.75, 15.5, 18.5, 25, 31.25, 39.5]);
for (const [, start, time] of chapters) assert.equal(Math.round(Number(start)), Number(time));
assert.ok(html.includes('id="film"') && content.includes('repeated cache reads'));
console.log('Film, poster, playback settings and usage context verified.');

assert.deepEqual(
  fs.readdirSync(path.join(out, 'fonts')).sort(),
  ['manrope.woff2', 'fraunces.woff2', 'manrope-OFL.txt', 'fraunces-OFL.txt'].sort(),
);
for (const font of ['manrope', 'fraunces']) {
  assert.equal(
    fs
      .readFileSync(path.join(out, 'fonts', font + '.woff2'))
      .subarray(0, 4)
      .toString(),
    'wOF2',
  );
  assert.match(fs.readFileSync(path.join(out, 'fonts', font + '-OFL.txt'), 'utf8'), /SIL OPEN FONT LICENSE/i);
}
for (const id of [
  'explore',
  'weeks',
  'sample-reader',
  'find-sample',
  'screenshots',
  'compare',
  'film',
  'playground',
  'install',
  'resources',
])
  assert.ok(ids.includes(id), 'Missing tour destination ' + id);
// Exercise the actual public data module with no browser or package install.
const tourFile = path.join(out, 'tour.mjs');
const { weeks, matchingViews, readSample, sampleLink, runs, attempts } = await import(pathToFileURL(tourFile));
const revision = createHash('sha256').update(fs.readFileSync(tourFile)).digest('hex').slice(0, 12);
assert.ok(fs.readFileSync(path.join(out, 'site.js'), 'utf8').includes('./tour.mjs?v=' + revision));
assert.equal(weeks.length, 12);
assert.equal(new Set(weeks.map(w => w.id)).size, weeks.length);
for (const [index, week] of weeks.entries()) {
  assert.ok(week.counts.every(n => Number.isInteger(n) && n >= 0));
  assert.ok(week.total <= 50 && week.counts[week.agent] > 0);
  for (const view of ['chat', 'notes', 'tools']) {
    const link = new URL(sampleLink(index,view), 'https://example.org/OpenEval/');
    assert.equal(link.pathname + link.hash, '/OpenEval/#explore');
    assert.deepEqual(readSample(link.search), {index,view});
  }
}
const nightjar = weeks.at(-1);
assert.equal(nightjar.total, 28);
assert.deepEqual(readSample('?week=other&read=tools'), {index: 11, view: 'chat'});
assert.deepEqual(matchingViews(nightjar, ' FIELD test '), ['notes']);
assert.deepEqual(matchingViews(nightjar, 'local copy'), ['tools']);
assert.deepEqual(matchingViews(nightjar, 'map'), ['chat', 'tools']);
assert.deepEqual(matchingViews(nightjar, 'no such chat'), []);
assert.deepEqual(matchingViews(nightjar, ''), ['chat', 'notes', 'tools']);
assert.equal(weeks.filter(w=>matchingViews(w,'keyboard').length).length, 2);
assert.equal(runs.length, 3);
for (const run of runs) {
  const rows = attempts(run);
  assert.equal(rows.length, 40);
  assert.equal(rows.filter(a => a.passed).length, run.passed);
  assert.equal(rows.reduce((n, a) => n + a.tokens, 0), run.tokens);
  const times = rows.map(a => a.duration).sort((a,b)=>a-b);
  assert.equal((times[19] + times[20]) / 2, run.time);
  assert.equal(new Set(rows.map(a => a.task.name)).size, 8);
  for (const a of rows) assert.equal(rows.filter(b => b.task === a.task).length, 5);
}
const firstAttempt = runs.map(run => attempts(run)[0]);
assert.ok(firstAttempt.every(a => a.task.demo === 'route'));
assert.deepEqual(firstAttempt.map(a => a.passed), [false, true, true]);
console.log('Verified 36 reader links, note and tool search, and 120 illustrative attempts.');

const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
for (const item of Object.keys(reviewed).filter((name) => name.startsWith('screenshots/'))) {
  assert.ok(
    readme.includes('media/' + item) && html.includes(item),
    'Release screenshot missing on a surface: ' + item,
  );
}
assert.ok(readme.includes('site/OpenEval-Glass.jpg') && readme.includes('OpenEval/OpenEval-Glass.mp4'));
assert.ok(readme.includes(sampleLink(11, 'notes')), 'README sample link must open the featured note');
assert.ok(readme.includes('## Build credits') && html.includes('OpenEval#build-credits'));
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const install =
  'git clone --branch v' +
  version +
  ' --depth 1 https://github.com/RasputinKaiser/OpenEval.git\ncd OpenEval\nnpm run open';
assert.ok(
  readme.includes(install) && html.includes(install),
  'The README and public install commands must match',
);
console.log('Tour, local typefaces, release screenshots, credits and install parity passed.');
