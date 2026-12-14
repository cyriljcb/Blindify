import 'package:flutter/foundation.dart' show kIsWeb, kReleaseMode;

/// Version web de l'app (`/play`, pour les iPhone) : servie par le Pi lui-même, donc l'adresse du
/// serveur est celle de la page — ni saisie, ni scan, ni recherche réseau (impossibles ou interdits dans
/// un navigateur en http://). null hors du web, et en développement (`flutter run -d chrome` sert la
/// page sur un autre port que le backend).
String? get adresseServeurDePage => kIsWeb && kReleaseMode ? Uri.base.origin : null;

final _formatCode = RegExp(r'^[A-Z0-9]{3,10}$');

/// Code de partie porté par le QR « iPhone » de la TV (`http://<pi>:5000/play/?code=XXXXX`, voir
/// host/shared/components.js:renderPlayQrCode). null s'il est absent ou mal formé.
String? codeDepuisLien(Uri lien) {
  final code = lien.queryParameters['code']?.trim().toUpperCase();
  return code != null && _formatCode.hasMatch(code) ? code : null;
}
