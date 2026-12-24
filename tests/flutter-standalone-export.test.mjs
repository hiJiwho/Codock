import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/sdk/ir-core.js');

const sampleUiJson = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { background: '#0A0D14', padding: 20, gap: 12 },
    nodes: ['text_1', 'btn_1'],
  },
  text_1: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'lbl_title', text: 'Standalone Flutter App', fontSize: 18, bold: true },
  },
  btn_1: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'btn_submit', label: 'Run', variant: 'primary' },
  },
});

describe('buildFlutterStandaloneDartSource', () => {
  it('generates runnable standalone Dart with main(), runApp(), MaterialApp, and bodockCallSync stub from uiJson', () => {
    const dart = buildFlutterStandaloneDartSource({
      id: 'standalone-demo',
      name: 'Standalone Demo',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
    });

    assert.ok(dart.includes("import 'package:flutter/material.dart';"));
    assert.ok(dart.includes('unused_element_parameter'), 'must suppress unused_element_parameter for _CodockTitleBar optional callbacks');
    assert.ok(!dart.includes('package:bodock_root'), 'must strip package:bodock_root import');
    assert.ok(dart.includes('void main('), 'must include void main() entrypoint');
    assert.ok(dart.includes('runApp('), 'must include runApp()');
    assert.ok(dart.includes('MaterialApp('), 'must include MaterialApp');
    assert.ok(dart.includes('class _CodockStandaloneApp extends StatelessWidget'));
    assert.ok(dart.includes('home: Builder(builder: (_) => buildRoot())'));
    assert.ok(dart.includes('String bodockCallSync('), 'must include bodockCallSync stub');
    assert.ok(dart.includes('{"ok":true,"hostMode":"standalone"}'), 'must return standalone hostMode');
    assert.ok(!dart.includes('Future<String> bodockCall('), 'must not add unused bodockCall stub');
    assert.ok(dart.includes('Widget buildRoot() => const _CodockGeneratedApp();'));
    assert.ok(dart.includes('class _CodockGeneratedApp extends StatefulWidget'));
    assert.ok(dart.includes('Standalone Flutter App'));
  });

  it('transforms dartCodeOverride by removing bodock_root import, adding material import, stubs, and entrypoint', () => {
    const customDart = `  import "package:bodock_root/bridge.dart" ;

Widget buildRoot() => const MyCustomScreen();

class MyCustomScreen extends StatelessWidget {
  const MyCustomScreen();
  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: () async {
        bodockCallSync('toast.show', {'message': 'hi'});
        await bodockCall('kv.get', {'key': 'theme'});
      },
      child: const Text('Click'),
    );
  }
}
`;

    const dart = buildFlutterStandaloneDartSource({
      id: 'custom-demo',
      name: 'Custom Demo',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
      dartCodeOverride: customDart,
    });

    assert.ok(dart.startsWith("import 'package:flutter/material.dart';\n"));
    assert.ok(!dart.includes('package:bodock_root'));
    assert.ok(dart.includes('String bodockCallSync('));
    assert.ok(dart.includes('Future<String> bodockCall('));
    assert.ok(dart.includes('void main()'));
    assert.ok(dart.includes('runApp(const _CodockStandaloneApp());'));
    assert.ok(dart.includes('home: Builder(builder: (_) => buildRoot())'));
    assert.ok(dart.includes('class MyCustomScreen extends StatelessWidget'));
  });

  it('falls back to _CodockGeneratedApp() when buildRoot( is absent in dartCodeOverride', () => {
    const customDart = `import 'package:flutter/material.dart';

class _CodockGeneratedApp extends StatelessWidget {
  const _CodockGeneratedApp();
  @override
  Widget build(BuildContext context) => const Scaffold(body: Text('Only App'));
}
`;

    const dart = buildFlutterStandaloneDartSource({
      id: 'no-buildroot',
      name: 'No BuildRoot',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
      dartCodeOverride: customDart,
    });

    assert.ok(dart.includes('void main()'));
    assert.ok(dart.includes('home: Builder(builder: (_) => _CodockGeneratedApp())'));
    assert.ok(!dart.includes('void bodockCallSync('));
    assert.ok(!dart.includes('Future<dynamic> bodockCall('));
  });

  it('does not add duplicate main() when custom Dart already defines void main(', () => {
    const customDart = `import 'package:flutter/material.dart';
import 'package:bodock_root/bridge.dart';

void main() {
  runApp(const MaterialApp(home: Scaffold(body: Text('Already Standalone'))));
}
`;

    const dart = buildFlutterStandaloneDartSource({
      id: 'already-main',
      name: 'Already Main',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
      dartCodeOverride: customDart,
    });

    assert.ok(!dart.includes('package:bodock_root'));
    const mainMatches = dart.match(/\bvoid\s+main\s*\(/g) ?? [];
    assert.equal(mainMatches.length, 1, 'should not duplicate void main()');
    assert.ok(!dart.includes('class _CodockStandaloneApp'));
  });

  it('does not duplicate bodockCallSync or bodockCall stubs when already defined', () => {
    const customDart = `import 'package:flutter/material.dart';

void bodockCallSync(String method, Map<String, dynamic> params) {}
Future<dynamic> bodockCall(String method, [Map<String, dynamic> params = const {}]) async => null;

Widget buildRoot() {
  bodockCallSync('toast.show', {'message': 'ok'});
  bodockCall('kv.get', {'key': 'x'});
  return const SizedBox.shrink();
}
`;

    const dart = buildFlutterStandaloneDartSource({
      id: 'existing-stubs',
      name: 'Existing Stubs',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
      dartCodeOverride: customDart,
    });

    const syncDefs = dart.match(/void\s+bodockCallSync\s*\(/g) ?? [];
    const asyncDefs = dart.match(/Future<dynamic>\s+bodockCall\s*\(/g) ?? [];
    assert.equal(syncDefs.length, 1, 'should not duplicate bodockCallSync definition');
    assert.equal(asyncDefs.length, 1, 'should not duplicate bodockCall definition');
  });

  it('keeps buildFlutterDartSource (.flutter.BDM) in Bo-dock dart_eval format', () => {
    const bdmDart = buildFlutterDartSource({
      id: 'bdm-check',
      name: 'BDM Check',
      projectKind: 'bodock-flutter',
      uiJson: sampleUiJson,
      tsCode: '',
    });

    assert.ok(bdmDart.includes("import 'package:bodock_root/bridge.dart';"));
    assert.ok(!bdmDart.includes('void main('));
  });

  it('ExportModal uses standalone Dart builder and includes build-windows job in workflow YAML', () => {
    const modalSrc = fs.readFileSync(new URL('../src/panels/ExportModal.tsx', import.meta.url), 'utf8');
    assert.ok(modalSrc.includes('buildLiveFlutterStandaloneDartPreview('));
    assert.ok(modalSrc.includes('build-windows:'));
    assert.ok(modalSrc.includes('runs-on: windows-latest'));
    assert.ok(modalSrc.includes('flutter create --platforms=windows .'));
    assert.ok(modalSrc.includes('flutter pub get'));
    assert.ok(modalSrc.includes('flutter build windows --release'));
    assert.ok(modalSrc.includes('build/windows/x64/runner/Release'));
    assert.ok(modalSrc.includes('name: app-windows'));
  });
});
