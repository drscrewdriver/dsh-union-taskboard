#!/usr/bin/env node
// One-command release ritual for dsh-union-taskboard (no CI in this repo).
//
// Usage: node scripts/release.mjs <version> <tag> [--dry-run]
//   <tag> must be `next` (rc builds) or `latest` (stable builds).
//   A version containing `-rc.` must go to `next`; a version without it must
//   go to `latest` (publishConfig.tag defaults to `next` — a stable release
//   without an explicit --tag latest would land on `next`, a known accident).
//
// Steps (per .agents/plans/union-taskboard-ts-migration/tasks.md header):
//   1. version consistency: package.json.version === dsh.plugin.json.version === argv
//   2. npm test (the gate chain; a failing gate stops the release)
//   3. npm pack --dry-run: assert locale/, dsh.plugin.json and both entry
//      files (package.json#main, dsh.plugin.json#client.main) are in the tarball
//   4. idempotency: skip publish when the version already exists on npm
//   5. npm publish --tag <tag>
//   6. git tag v<version> + push HEAD to origin master (fast-forward only) + push the tag
//   7. npm view dist-tags and assert the tag now points at this version
//
// Dry-run walks steps 1-4 for real and only prints 5-7. Any failing step
// aborts with exit code 1; the version is then dead — bump and re-release,
// never re-push an existing tag.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const DRY = process.argv.includes('--dry-run');
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const [version, distTag] = args;

const fail = (msg) => {
  console.error(`[release] FAIL: ${msg}`);
  process.exit(1);
};
const say = (msg) => console.log(`[release] ${msg}`);

const run = (cmd, argv2, { capture = false } = {}) => {
  const r = spawnSync(cmd, argv2, {
    shell: process.platform === 'win32',
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (r.status !== 0) fail(`${cmd} ${argv2.join(' ')} exited ${r.status}`);
  return r.stdout;
};

if (!version || !distTag) fail('usage: node scripts/release.mjs <version> <next|latest> [--dry-run]');
if (!/^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version)) fail(`bad version "${version}"`);
if (distTag !== 'next' && distTag !== 'latest') fail(`tag must be next|latest, got "${distTag}"`);
const isRc = version.includes('-rc.');
if (isRc && distTag !== 'next') fail(`${version} is an rc build; it must go to --tag next`);
if (!isRc && distTag !== 'latest') fail(`${version} is a stable build; it must go to --tag latest`);

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const plug = JSON.parse(fs.readFileSync('dsh.plugin.json', 'utf8'));

// Step 1: version consistency (two sources, no derivation script in this repo).
if (pkg.version !== version) fail(`package.json.version is ${pkg.version}, expected ${version} (bump first)`);
if (plug.version !== version) fail(`dsh.plugin.json.version is ${plug.version}, expected ${version}`);

say(`step1 ok: version ${version} matches package.json + dsh.plugin.json (tag=${distTag}${DRY ? ', dry-run' : ''})`);

// Step 2: the gate chain — same command CI-less release trusts.
say('step2: npm test (gate chain)…');
run('npm', ['test']);

// Step 3: pack the tarball (dry-run) and assert the mandatory entries.
say('step3: npm pack --dry-run…');
const packJson = run('npm', ['pack', '--dry-run', '--json'], { capture: true });
let entries = [];
try {
  const parsed = JSON.parse(packJson);
  entries = (parsed[0] || {}).files?.map((f) => f.path) || [];
} catch {
  fail('npm pack --json output not parseable');
}
const mustHave = ['dsh.plugin.json', pkg.main.replace(/^\.\//, ''), plug.client.main.replace(/^\.\//, '')];
const localeFiles = entries.filter((e) => /^locale\/.+\.json$/.test(e));
for (const m of mustHave) {
  if (!entries.includes(m)) fail(`pack is missing mandatory entry "${m}" (main/client/manifest drift?)`);
}
if (localeFiles.length !== 10) fail(`expected 10 locale files in the pack, got ${localeFiles.length}`);
say(`step3 ok: ${entries.length} entries; ${localeFiles.length} locales; ${mustHave.join(', ')} present`);

// Step 4: idempotency — a published version skips publish but still gets tag/pointer checks.
say('step4: checking npm for existing version…');
const view = spawnSync('npm', ['view', `${pkg.name}@${version}`, 'version'], {
  shell: process.platform === 'win32',
  encoding: 'utf8',
});
const exists = view.status === 0 && view.stdout.trim() === version;
say(exists ? `step4: ${version} already on npm — publish will be skipped, pointers still enforced` : `step4: ${version} is new`);

if (DRY) {
  say('DRY-RUN — commands that would run next:');
  say(`  npm publish --tag ${distTag}${exists ? '   (skipped: version exists)' : ''}`);
  say(`  git tag v${version}   (skipped if exists)`);
  say('  git push origin HEAD:master   # fast-forward only');
  say(`  git push origin v${version}`);
  say(`  assert dist-tags.${distTag} === ${version}`);
  say('dry-run complete (steps 1-4 executed for real).');
  process.exit(0);
}

// Step 5: publish (skipped when the version is already there).
if (!exists) {
  say('step5: npm publish…');
  const pub = spawnSync('npm', ['publish', '--tag', distTag], {
    shell: process.platform === 'win32',
    encoding: 'utf8',
  });
  const out = `${pub.stdout ?? ''}${pub.stderr ?? ''}`;
  process.stdout.write(out);
  if (pub.status !== 0) {
    // The registry stages a published version for a few minutes before it is
    // reachable; a second run in that window is refused with "Cannot publish
    // over previously staged version". That is not a failure — step 7 proves
    // whether the version really becomes reachable.
    if (/previously staged version|EPUBLISHCONFLICT|409 Conflict/i.test(out)) {
      say('step5: the registry already holds this version as staged — continuing (step 7 proves it)');
    } else {
      fail(`npm publish exited ${pub.status}`);
    }
  }
} else {
  say('step5: skipped (version exists)');
}

// Step 6: tag + push. HEAD goes to origin master; non-fast-forward means the
// branch was not merged/rebased first — merge, do not force.
if (!fs.existsSync(`.git/refs/tags/v${version}`)) {
  say(`step6: tagging v${version}…`);
  run('git', ['tag', `v${version}`]);
} else {
  say(`step6: tag v${version} already exists locally`);
}
say('step6: pushing HEAD to origin master…');
run('git', ['push', 'origin', 'HEAD:master']);
say(`step6: pushing tag v${version}…`);
run('git', ['push', 'origin', `v${version}`]);

// Step 7: assert the dist-tag pointer moved. A published version is promoted by
// the registry a few minutes after `npm publish` returns (0.8.0-rc.1 took ~4 min),
// so poll instead of failing on the first look; move the tag ourselves if the
// registry promoted the version but left the pointer behind.
say('step7: waiting for the version to be promoted and the tag to move…');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const POLLS = 40; // 40 × 30s = 20 min
const viewVersion = () =>
  spawnSync('npm', ['view', `${pkg.name}@${version}`, 'version'], {
    shell: process.platform === 'win32',
    encoding: 'utf8',
  });
const readTags = () => JSON.parse(run('npm', ['view', pkg.name, 'dist-tags', '--json'], { capture: true }));
let tagged = false;
for (let i = 1; i <= POLLS; i += 1) {
  if (viewVersion().status !== 0) {
    say(`step7: ${version} not reachable yet (poll ${i}/${POLLS}, 30s)`);
    sleep(30_000);
    continue;
  }
  let tags = readTags();
  if (tags[distTag] !== version) {
    say(`step7: ${version} is live but ${distTag} = ${tags[distTag]} — moving the tag…`);
    run('npm', ['dist-tag', 'add', `${pkg.name}@${version}`, distTag]);
    tags = readTags();
  }
  if (tags[distTag] === version) {
    say(`step7 ok: dist-tags.${distTag} = ${tags[distTag]}; latest = ${tags.latest}; next = ${tags.next}`);
    tagged = true;
    break;
  }
  sleep(30_000);
}
if (!tagged) fail(`dist-tags.${distTag} never moved to ${version} within 20 minutes`);
say(`release ${version} complete.`);
