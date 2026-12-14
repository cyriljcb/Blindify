import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:provider/provider.dart';

import '../services/decouverte_serveur.dart';
import '../services/game_connection.dart';
import '../services/version_web.dart';
import '../theme.dart';

/// Scan du QR affiché sur l'écran public pendant le lobby (voir host/display.js) — payload JSON
/// `{"server": "...", "code": "..."}`. Poussé en modal par-dessus ConnectScreen (Navigator.push),
/// sans ajouter d'AppScreen dédié : c'est un sous-flux local à l'écran de connexion, pas un état
/// piloté par GameConnection.
class QrScanScreen extends StatefulWidget {
  const QrScanScreen({super.key});

  @override
  State<QrScanScreen> createState() => _QrScanScreenState();
}

class _QrScanScreenState extends State<QrScanScreen> {
  final MobileScannerController _controller = MobileScannerController();
  bool _traitementEnCours = false;
  String? _erreur;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  /// Dernier QR ayant échoué, et quand — review fonctionnelle 2026-12-12 : la caméra redétecte le
  /// même QR plusieurs fois par seconde, et chaque détection relançait une connexion vouée à l'échec.
  String? _dernierRawEchoue;
  DateTime? _dernierEchecA;
  static const _delaiAvantNouvelEssai = Duration(seconds: 4);

  String? _etape;

  Future<void> _onDetect(BarcodeCapture capture) async {
    if (_traitementEnCours || capture.barcodes.isEmpty) return;

    final raw = capture.barcodes.first.rawValue;
    if (raw == null) return;
    if (raw == _dernierRawEchoue && _dernierEchecA != null && DateTime.now().difference(_dernierEchecA!) < _delaiAvantNouvelEssai) {
      return;
    }

    String? server;
    String? code;
    try {
      final data = jsonDecode(raw) as Map<String, dynamic>;
      server = data['server'] as String?;
      code = data['code'] as String?;
    } catch (_) {
      // Pas du JSON : peut-être le QR « iPhone », affiché juste à côté — même serveur, même code.
      final lien = Uri.tryParse(raw);
      if (lien != null && lien.isScheme('http') && lien.path.startsWith('/play')) {
        server = lien.origin;
        code = codeDepuisLien(lien);
      }
      // Sinon QR d'une autre appli / mal formé — message ci-dessous, puis on continue de scanner.
    }

    if (server == null || code == null) {
      _noterEchec(raw, "QR non reconnu — scanne celui affiché sur l'écran public de la partie.");
      return;
    }

    setState(() {
      _traitementEnCours = true;
      _erreur = null;
      _etape = 'Connexion au serveur...';
    });

    final game = context.read<GameConnection>();
    final serveurNettoye = normaliserUrlServeur(server);

    // Scanné depuis JoinScreen alors qu'on est déjà connecté au même serveur (cas le plus courant
    // en pratique : même Raspberry Pi qu'avant, seul le code de partie change à chaque soirée) —
    // pas besoin de rouvrir une connexion, juste récupérer le nouveau code.
    if (game.connected && game.serverUrl == serveurNettoye) {
      game.setPendingJoinCode(code);
      if (mounted) Navigator.of(context).pop();
      return;
    }

    // Review fonctionnelle 2026-12-12 : le QR porte l'adresse tapée sur la page host — « localhost »
    // si elle est ouverte sur le serveur lui-même, ou « pi.local », que certains Android ne résolvent
    // pas. Dans ces cas on retombe sur la recherche du Pi sur le Wi-Fi, en gardant le code scanné.
    game.pendingJoinCode = code;
    var ok = !estAdresseLocaleAuPoste(serveurNettoye) && await game.connect(serveurNettoye, timeout: const Duration(seconds: 8));
    if (!ok && mounted) {
      setState(() => _etape = 'Adresse injoignable — recherche du serveur sur le Wi-Fi...');
      game.pendingJoinCode = code;
      ok = await game.chercherEtConnecter();
    }

    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop();
    } else {
      setState(() => _traitementEnCours = false);
      _noterEchec(raw, game.errorMessage ?? 'Connexion impossible — vérifie que tu es sur le même Wi-Fi que le Pi.');
    }
  }

  void _noterEchec(String raw, String message) {
    _dernierRawEchoue = raw;
    _dernierEchecA = DateTime.now();
    if (_erreur == message) return;
    setState(() => _erreur = message);
  }

  /// Caméra refusée ou absente (review fonctionnelle 2026-12-12) : l'écran restait noir sans
  /// explication. Renvoie vers les alternatives de l'écran de connexion.
  Widget _erreurCamera(BuildContext context, MobileScannerException erreur) {
    final message = erreur.errorCode == MobileScannerErrorCode.permissionDenied
        ? "Blindify n'a pas accès à la caméra. Autorise-la dans les réglages du téléphone, ou reviens en arrière et utilise « Chercher le serveur sur le Wi-Fi »."
        : "Caméra indisponible sur ce téléphone. Reviens en arrière et utilise « Chercher le serveur sur le Wi-Fi », puis tape le code de la partie.";
    return ColoredBox(
      color: BlindifyColors.bg,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.no_photography_rounded, size: 48, color: BlindifyColors.coral),
              const SizedBox(height: 12),
              Text(message, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyLarge),
              const SizedBox(height: 16),
              FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Retour')),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: BlindifyColors.bg,
      appBar: AppBar(
        backgroundColor: BlindifyColors.bg,
        foregroundColor: BlindifyColors.ink,
        title: const Text('Scanner le QR'),
        actions: [
          IconButton(
            icon: const Icon(Icons.flash_on_rounded),
            onPressed: () => _controller.toggleTorch(),
            tooltip: 'Lampe torche',
          ),
        ],
      ),
      body: Stack(
        fit: StackFit.expand,
        children: [
          MobileScanner(controller: _controller, onDetect: _onDetect, errorBuilder: _erreurCamera),
          _ScanFrame(),
          if (_traitementEnCours)
            Container(
              color: Colors.black54,
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const CircularProgressIndicator(color: BlindifyColors.cobalt),
                    if (_etape != null) ...[
                      const SizedBox(height: 16),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 24),
                        child: Text(_etape!, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          if (_erreur != null)
            Positioned(
              left: 16,
              right: 16,
              bottom: 32,
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: BlindifyColors.surface,
                  border: Border.all(color: BlindifyColors.coral, width: 2),
                  borderRadius: BorderRadius.circular(8),
                  boxShadow: hardShadow(BlindifyColors.coral, offset: 4),
                ),
                child: Text(
                  _erreur!,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: BlindifyColors.ink, fontWeight: FontWeight.w600),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Cadre de visée purement décoratif — même langage graphique (bordure épaisse "encre") que le
/// reste de l'app, pour indiquer où pointer la caméra.
class _ScanFrame extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Center(
      child: Container(
        width: 240,
        height: 240,
        decoration: BoxDecoration(
          border: Border.all(color: BlindifyColors.mustard, width: 3),
          borderRadius: BorderRadius.circular(16),
        ),
      ),
    );
  }
}
