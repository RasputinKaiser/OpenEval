import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.pages-dist');
const allowed = ['OpenEval-One.jpg','OpenEval-One.mp4','screenshots','demos','.nojekyll','404.html','icon.svg','index.html','robots.txt','site.js','sitemap.xml','social.svg','social.png','styles.css'];
assert.deepEqual(fs.readdirSync(out).sort(), allowed.sort(), 'Only public website assets may be deployed');
const html = fs.readFileSync(path.join(out,'index.html'),'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size, ids.length, 'IDs must be unique');
for (const [,target] of html.matchAll(/(?:href|src|poster)="([^"]+)"/g)) {
  if (target.startsWith('#')) { if(target.length>1) assert.ok(ids.includes(target.slice(1)), `Missing anchor ${target}`); continue; }
  if (/^https:\/\//.test(target)) {
    const url = new URL(target);
    if(url.hostname === 'github.com' && url.pathname.includes('/blob/')) {
      const parts = url.pathname.split('/');
      const file = parts.slice(5).join('/');
      assert.ok(fs.existsSync(path.join(root,file)), `Missing documentation ${file}`);
    }
    continue;
  }
  if (target.startsWith('mailto:')) {
    assert.equal(target, 'mailto:rasputinkaiser@artificiallexicon.com', 'Project email links must use the dedicated contact address');
    continue;
  }
  assert.ok(fs.existsSync(path.join(out,target.split('?')[0])), `Missing local asset ${target}`);
}
assert.ok(html.includes('href="mailto:rasputinkaiser@artificiallexicon.com"'), 'The project contact must be available without JavaScript');
assert.ok(!html.includes('{{'), 'No unresolved placeholders');
assert.ok(html.includes('EXAMPLE DATA') && html.includes('not a benchmark result'), 'Illustration provenance must be explicit');
assert.ok(html.includes('id="install-command"'), 'Install commands must be available without JavaScript');
console.log(`Pages checks passed: ${allowed.length} allowlisted entries, links, anchors, release substitutions, example provenance.`);

assert.deepEqual(fs.readdirSync(path.join(out, 'demos')).sort(), ['firefly-garden.html', 'kinetic-marble-lab.html', 'map-route-planner-v2.html']);
for (const name of fs.readdirSync(path.join(out,'demos'))) {
  const demo = fs.readFileSync(path.join(out,'demos',name),'utf8');
  assert.ok(demo.includes('Content-Security-Policy'), 'Reference demos require a network-restricting policy');
  assert.ok(demo.includes("connect-src 'none'"), 'Demo network requests must be blocked');
}
console.log('Reference demo allowlist and network policies passed.');

assert.deepEqual(fs.readdirSync(path.join(out, 'screenshots')).sort(), ['collection-overview.png', 'model-analytics.png']);
for (const name of fs.readdirSync(path.join(out, 'screenshots'))) {
  assert.deepEqual(fs.readFileSync(path.join(out, 'screenshots', name)), fs.readFileSync(path.join(root, 'media/screenshots', name)), 'Published screenshot must match reviewed original');
}
console.log('Reviewed screenshot allowlist and original-byte parity passed.');

for (const name of fs.readdirSync(path.join(out, 'screenshots'))) {
  const png = fs.readFileSync(path.join(out, 'screenshots', name));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString();
    assert.ok(!['tEXt', 'zTXt', 'iTXt', 'eXIf'].includes(type), 'Screenshot must not publish text or EXIF metadata');
    offset += length + 12;
    assert.ok(offset <= png.length, 'PNG chunks must be intact');
  }
}
console.log('Screenshot metadata privacy checks passed.');

const reviewed = {
  'OpenEval-One.mp4': '7af4ddb6083f451b243acb711031c0fe3e54e441c1b88e191f71585181387e3b',
  'OpenEval-One.jpg': '8a008078af44380ada044464dcffa2a0029ec508f3354ce7623886703d66831d',
};
for (const [file, expected] of Object.entries(reviewed)) {
  const hash = createHash('sha256').update(fs.readFileSync(path.join(out, file))).digest('hex');
  assert.equal(hash, expected, 'Only the reviewed film and poster can be published');
}
const film = html.match(/<video\b[^>]*>/)?.[0] || '';
assert.match(film, /controls/);
assert.match(film, /preload="none"/);
assert.doesNotMatch(film, /autoplay/);
assert.match(html, /<source src="OpenEval-One.mp4" type="video\/mp4">/);
assert.ok(html.includes('id="film"') && html.includes('repeated cache reads'));
console.log('Film, poster, playback settings and usage context verified.');
