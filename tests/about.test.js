import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const buildScript = readFileSync(new URL('../scripts/build-pages.sh', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('About dialog contains the app identity, creator, and requested links', () => {
  assert.match(html, /id="about-button"/);
  assert.match(html, /id="about-dialog"/);
  assert.match(html, /Surge XT Preset Studio/);
  assert.match(html, /Nicholas GIrga/);
  assert.match(html, /id="about-version" title="Local development build">dev<\/span>/);
  assert.match(html, /https:\/\/nickgirga\.com"/);
  assert.match(html, /https:\/\/nickgirga\.com\/music"/);
  assert.match(html, /https:\/\/ko-fi\.com\/nickgirga"/);
  assert.match(html, /id="about-source-link"/);
});

test('Pages build injects the app commit and updates all repository links', () => {
  assert.match(buildScript, /const version = commit === 'local-build' \? 'dev' : commit\.slice\(0, 12\)/);
  assert.match(buildScript, /about-version/);
  assert.ok(buildScript.includes('replaceAll(`href="${gitlab}"`, `href="${process.env.SOURCE_CODE_URL}"`)'));
});

test('footer exposes the correctly spelled Report an Issue link', () => {
  const issueUrl = 'https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io/-/work_items/new?type=Issue&initialCreationContext=list-route';
  assert.ok(html.includes(`id="report-issue-link" href="${issueUrl}"`));
  assert.match(html, />Report an Issue /);
  assert.ok(buildScript.includes('replaceAll(`href="${gitlab}"`'));
});

test('README documents both repositories, PRs on both platforms, and GitLab-only issue tracking', () => {
  assert.match(readme, /GitLab repository\]\(https:\/\/gitlab\.com\/surge-xt-preset-studio\/surge-xt-preset-studio\.gitlab\.io\)/);
  assert.match(readme, /GitHub repository\]\(https:\/\/github\.com\/Surge-XT-Preset-Studio\/surge-xt-preset-studio\.github\.io\)/);
  assert.match(readme, /Pull requests are welcome on \*\*both GitLab and GitHub\*\*/);
  assert.match(readme, /\*\*Issue tracking is handled exclusively on GitLab\*\*/);
  assert.match(readme, /GitLab issue tracker to report an issue\]\(https:\/\/gitlab\.com\/surge-xt-preset-studio\/surge-xt-preset-studio\.gitlab\.io\/-\/work_items\/new\?type=Issue&initialCreationContext=list-route\)/);
});
