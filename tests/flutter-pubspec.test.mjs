import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  sanitizeDartPackageName,
  formatYamlScalar,
  buildFlutterStandalonePubspecYaml,
} = require('../dist-electron/sdk/flutter-pubspec.js');

describe('sdk/flutter-pubspec.ts — sanitizeDartPackageName', () => {
  it('prefixes Flutter/Dart SDK reserved package names with codock_', () => {
    assert.equal(sanitizeDartPackageName('flutter'), 'codock_flutter');
    assert.equal(sanitizeDartPackageName('점수 카운터 Flutter'), 'codock_flutter');
    assert.equal(sanitizeDartPackageName('flutter_test'), 'codock_flutter_test');
    assert.equal(sanitizeDartPackageName('flutter_driver'), 'codock_flutter_driver');
    assert.equal(sanitizeDartPackageName('flutter_web_plugins'), 'codock_flutter_web_plugins');
    assert.equal(sanitizeDartPackageName('dart'), 'codock_dart');
    assert.equal(sanitizeDartPackageName('test'), 'codock_test');
    assert.equal(sanitizeDartPackageName('sky_engine'), 'codock_sky_engine');
  });

  it('normalizes separators, casing, and leading/trailing underscores', () => {
    assert.equal(sanitizeDartPackageName('my-app'), 'my_app');
    assert.equal(sanitizeDartPackageName('___My---Cool  App___'), 'my_cool_app');
    assert.equal(sanitizeDartPackageName('CodockDemo'), 'codockdemo');
  });

  it('falls back to codock_app when input has no ASCII identifier characters', () => {
    assert.equal(sanitizeDartPackageName(''), 'codock_app');
    assert.equal(sanitizeDartPackageName('   '), 'codock_app');
    assert.equal(sanitizeDartPackageName('!!!'), 'codock_app');
    assert.equal(sanitizeDartPackageName('점수 카운터'), 'codock_app');
  });

  it('prefixes names starting with a digit with app_', () => {
    assert.equal(sanitizeDartPackageName('123app'), 'app_123app');
    assert.equal(sanitizeDartPackageName('2026-counter'), 'app_2026_counter');
  });

  it('prefixes Dart reserved words with codock_', () => {
    assert.equal(sanitizeDartPackageName('class'), 'codock_class');
    assert.equal(sanitizeDartPackageName('default'), 'codock_default');
    assert.equal(sanitizeDartPackageName('return'), 'codock_return');
    assert.equal(sanitizeDartPackageName('switch'), 'codock_switch');
    assert.equal(sanitizeDartPackageName('void'), 'codock_void');
  });

  it('is idempotent on already sanitized package names', () => {
    assert.equal(sanitizeDartPackageName('codock_flutter'), 'codock_flutter');
    assert.equal(sanitizeDartPackageName('app_123app'), 'app_123app');
    assert.equal(sanitizeDartPackageName('codock_app'), 'codock_app');
  });
});

describe('sdk/flutter-pubspec.ts — formatYamlScalar & buildFlutterStandalonePubspecYaml', () => {
  it('safely quotes colons, quotes, backslashes, and newlines as valid single-line YAML scalars', () => {
    const cases = [
      'App: v1',
      '"hi"',
      "it's: \"quoted\" \\ path",
      'line1\nline2',
      'line1\r\nline2\tindented',
    ];

    for (const input of cases) {
      const scalar = formatYamlScalar(input);
      assert.ok(scalar.startsWith('"') && scalar.endsWith('"'), `expected double-quoted scalar for ${input}`);
      assert.ok(!/[\r\n]/.test(scalar), `scalar must not contain raw newlines: ${scalar}`);
      assert.equal(JSON.parse(scalar), input, `YAML double-quoted scalar must round-trip: ${scalar}`);
    }
  });

  it('builds a valid pubspec.yaml with sanitized name and escaped description', () => {
    const yaml = buildFlutterStandalonePubspecYaml({
      packageName: '점수 카운터 Flutter',
      description: 'App: v1 "hi"\nline2 \\ test',
    });

    const lines = yaml.trimEnd().split('\n');
    assert.equal(lines[0], 'name: codock_flutter');
    assert.ok(lines[1].startsWith('description: "'), 'description must be a quoted single-line YAML scalar');
    const descScalar = lines[1].slice('description: '.length);
    assert.equal(JSON.parse(descScalar), 'App: v1 "hi"\nline2 \\ test');
    assert.ok(yaml.includes('publish_to: none'));
    assert.ok(yaml.includes('sdk: ">=3.0.0 <4.0.0"'));
    assert.ok(yaml.includes('uses-material-design: true'));
  });

  it('ExportModal.tsx references sanitizeDartPackageName and buildFlutterStandalonePubspecYaml', () => {
    const modalSrc = fs.readFileSync(new URL('../src/panels/ExportModal.tsx', import.meta.url), 'utf8');
    assert.ok(modalSrc.includes('sanitizeDartPackageName'));
    assert.ok(modalSrc.includes('buildFlutterStandalonePubspecYaml'));
  });
});
