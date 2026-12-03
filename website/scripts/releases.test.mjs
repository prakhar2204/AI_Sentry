import assert from 'node:assert/strict';
import test from 'node:test';
import { windowsInstaller, latestWindowsInstaller, RELEASE_API } from '../src/lib/releases.ts';

const url = 'https://github.com/prakhar2204/AI_Sentry/releases/download/v9.8.7/Sentryphi-Setup-9.8.7.exe';
const asset = { name: 'Sentryphi-Setup-9.8.7.exe', state: 'uploaded', size: 300, browser_download_url: url };
const release = { draft: false, prerelease: false, assets: [asset] };
test('resolves an arbitrary future stable release, ignoring blockmap and Linux files', () => {
  assert.equal(windowsInstaller({ ...release, assets: [
    { ...asset, name: asset.name + '.blockmap' }, { ...asset, name: 'Sentryphi.AppImage' }, asset,
  ] }), url);
});
test('rejects drafts, prereleases, incomplete, ambiguous and untrusted assets', () => {
  for (const invalid of [null, {}, { ...release, draft: true }, { ...release, prerelease: true },
    { ...release, assets: [] }, { ...release, assets: [null] }, { ...release, assets: [asset, asset] },
    ...[{ size: 0 }, { state: 'new' }, { name: 'unrelated.exe' },
      { browser_download_url: 'https://evil.example/Sentryphi-Setup-9.8.7.exe' },
      { browser_download_url: url.replace('AI_Sentry', 'different-repo') },
    ].map(change => ({ ...release, assets: [{ ...asset, ...change }] }))]) {
    assert.equal(windowsInstaller(invalid), null);
  }
});
test('looks up at click time without a cached or pinned version', async () => {
  const fakeFetch = async (input, options) => {
    assert.equal(input, RELEASE_API);
    assert.equal(options?.cache, 'no-store');
    assert.ok(options?.signal);
    return new Response(JSON.stringify(release));
  };
  assert.equal(await latestWindowsInstaller(fakeFetch), url);
});
test('fails clearly on rate limits, missing assets, network failures and malformed JSON', async () => {
  for (const status of [403, 404, 429, 500]) {
    await assert.rejects(latestWindowsInstaller(async () => new Response('', { status })));
  }
  await assert.rejects(latestWindowsInstaller(async () => new Response('{}')));
  await assert.rejects(latestWindowsInstaller(async () => new Response('not-json')));
  await assert.rejects(latestWindowsInstaller(async () => { throw new Error('offline'); }));
});
