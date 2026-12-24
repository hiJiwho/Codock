import 'dart:io';

import 'package:dart_eval/dart_eval.dart';
import 'package:flutter_eval/flutter_eval.dart';

import 'bodock_eval_plugin.dart';

/// Compiles a single Dart source file into a `dart_eval` `.evc` bytecode file
/// using `flutterEvalPlugin` and [BodockEvalPlugin.compileOnly].
int compileDartFileToEvc({
  required String srcPath,
  required String outPath,
  String packageName = 'codock_module',
}) {
  final srcFile = File(srcPath);
  if (!srcFile.existsSync()) {
    throw FileSystemException('Source Dart file not found', srcPath);
  }

  final source = srcFile.readAsStringSync();
  final pkgName = _sanitizePackageName(packageName);

  final compiler = Compiler()
    ..addPlugin(flutterEvalPlugin)
    ..addPlugin(const BodockEvalPlugin.compileOnly());

  final program = compiler.compile({
    pkgName: {'main.dart': source},
  });
  final bytes = program.write().buffer.asUint8List();

  final outFile = File(outPath);
  outFile.parent.createSync(recursive: true);
  outFile.writeAsBytesSync(bytes, flush: true);
  return bytes.length;
}

String _sanitizePackageName(String raw) {
  final cleaned = raw
      .trim()
      .toLowerCase()
      .replaceAll('-', '_')
      .replaceAll(RegExp(r'[^a-z0-9_]'), '_');
  if (cleaned.isEmpty) return 'codock_module';
  if (RegExp(r'^[0-9]').hasMatch(cleaned)) return 'mod_$cleaned';
  return cleaned;
}
