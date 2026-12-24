import 'package:dart_eval/dart_eval_bridge.dart';

/// Compile-time only `dart_eval` plugin matching Bo-dock's
/// `BodockEvalPlugin.compileOnly()` declarations under
/// `package:bodock_root/bridge.dart`.
class BodockEvalPlugin implements EvalPlugin {
  static const String libraryUri = 'package:bodock_root/bridge.dart';

  static const BridgeTypeSpec _widgetTypeSpec = BridgeTypeSpec(
    'package:flutter/src/widgets/framework.dart',
    'Widget',
  );

  const BodockEvalPlugin.compileOnly();

  @override
  String get identifier => 'package:bodock_root';

  @override
  void configureForCompile(BridgeDeclarationRegistry registry) {
    final stringType = BridgeTypeAnnotation(BridgeTypeRef(CoreTypes.string));
    final intType = BridgeTypeAnnotation(BridgeTypeRef(CoreTypes.int));
    final doubleType = BridgeTypeAnnotation(BridgeTypeRef(CoreTypes.double));
    final boolType = BridgeTypeAnnotation(BridgeTypeRef(CoreTypes.bool));
    final futureStringType = BridgeTypeAnnotation(
      BridgeTypeRef(CoreTypes.future, [stringType]),
    );
    final widgetType = BridgeTypeAnnotation(BridgeTypeRef(_widgetTypeSpec));

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockCall',
        BridgeFunctionDef(
          returns: futureStringType,
          params: [
            BridgeParameter('action', stringType, false),
            BridgeParameter('payloadJson', stringType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockCallSync',
        BridgeFunctionDef(
          returns: stringType,
          params: [
            BridgeParameter('action', stringType, false),
            BridgeParameter('payloadJson', stringType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockModuleId',
        BridgeFunctionDef(returns: stringType, params: const []),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockModuleTier',
        BridgeFunctionDef(returns: stringType, params: const []),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockNativePenCanvas',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('controllerId', stringType, false),
            BridgeParameter('backgroundColorValue', intType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockNativeWebView',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('controllerId', stringType, false),
            BridgeParameter('initialUrl', stringType, false),
            BridgeParameter('initialHtml', stringType, false),
            BridgeParameter('jsChannelName', stringType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockEmbedModule',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('targetModuleId', stringType, false),
            BridgeParameter('widgetMode', boolType, false),
            BridgeParameter('paramsJson', stringType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockContainer',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('colorValue', intType, false),
            BridgeParameter('padding', doubleType, false),
            BridgeParameter('borderRadius', doubleType, false),
            BridgeParameter('child', widgetType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockIcon',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('codePoint', intType, false),
            BridgeParameter('size', doubleType, false),
            BridgeParameter('colorValue', intType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockMaterial',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('colorValue', intType, false),
            BridgeParameter('elevation', doubleType, false),
            BridgeParameter('borderRadius', doubleType, false),
            BridgeParameter('child', widgetType, false),
          ],
        ),
      ),
    );

    registry.defineBridgeTopLevelFunction(
      BridgeFunctionDeclaration(
        libraryUri,
        'bodockStyledText',
        BridgeFunctionDef(
          returns: widgetType,
          params: [
            BridgeParameter('text', stringType, false),
            BridgeParameter('fontSize', doubleType, false),
            BridgeParameter('colorValue', intType, false),
            BridgeParameter('bold', boolType, false),
          ],
        ),
      ),
    );
  }

  @override
  void configureForRuntime(Runtime runtime) {
    // Compile-time only plugin; runtime bridges are provided by Bo-dock host.
  }
}
