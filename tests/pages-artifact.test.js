import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const buildScript = readFileSync(new URL('../scripts/build-pages.sh', import.meta.url), 'utf8');
const listMatch = buildScript.match(/REQUIRED_SITE_FILES=\(([^)]*)\)/s);
const requiredFiles = listMatch
  ? listMatch[1].split(/\s+/).map(value => value.trim()).filter(Boolean)
  : [];

test('production copy list contains only required tracked source files', () => {
  assert.deepEqual(requiredFiles, [
    'index.html',
    'styles.css',
    'README.md',
    'PREVIEW_SETUP.md',
    'DEPLOYMENT.md',
    'THIRD_PARTY_NOTICES.md',
  ]);
  for (const file of requiredFiles) {
    assert.doesNotThrow(() => execFileSync('git', ['ls-files', '--error-unmatch', file], { stdio: 'pipe' }), `${file} must be tracked`);
  }
});

test('gitignored planning files are not packaged', () => {
  assert.equal(requiredFiles.includes('IMPLEMENTATION_CHECKLIST.md'), false);
  assert.equal(requiredFiles.includes('PREVIEW_IMPL.md'), false);
  assert.equal(requiredFiles.includes('.examples'), false);
});

test('generated preview assets and .nojekyll are created rather than copied from gitignored source', () => {
  assert.match(buildScript, /scripts\/build-preview\.sh/);
  assert.match(buildScript, /: > "\$\{PUBLISH_DIR\}\/\.\.?nojekyll"/);
});
