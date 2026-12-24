import 'dart:io';

import 'package:codock_evc_compiler/evc_compiler.dart';
import 'package:flutter_test/flutter_test.dart';

/// Runner entrypoint for `flutter test test/compile_evc_test.dart`
/// so `flutter_eval` (which requires Flutter's `dart:ui` runtime) can
/// compile `.dart` -> `.evc` bytecode without an external binary.
///
/// Inputs via environment variables:
///   - `CODOCK_EVC_SRC`: absolute path to input `main.dart`
///   - `CODOCK_EVC_OUT`: absolute path to output `module.evc`
///   - `CODOCK_EVC_PKG`: optional Dart package name (default `codock_module`)
void main() {
  test('compile dart source to module.evc', () {
    final srcPath = Platform.environment['CODOCK_EVC_SRC']?.trim() ?? '';
    final outPath = Platform.environment['CODOCK_EVC_OUT']?.trim() ?? '';
    final pkgName = Platform.environment['CODOCK_EVC_PKG']?.trim() ?? 'codock_module';

    if (srcPath.isEmpty || outPath.isEmpty) {
      fail('CODOCK_EVC_SRC and CODOCK_EVC_OUT environment variables are required.');
    }

    final bytes = compileDartFileToEvc(
      srcPath: srcPath,
      outPath: outPath,
      packageName: pkgName,
    );
    expect(bytes, greaterThan(0));
  });
}
