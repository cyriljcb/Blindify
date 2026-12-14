import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';

import '../motion.dart';
import '../services/game_connection.dart';
import '../widgets/carte_ecart.dart';
import '../widgets/game_card.dart';
import '../widgets/serie_badge.dart';

/// Annonce de série (retour utilisateur du 2026-08-24) — reste affiché jusqu'à l'événement suivant
/// (RoundStarted ou BonusStakeOptions), envoyé par le serveur seulement une fois le host prêt à
/// enchaîner : pas de minuteur local ici, la disparition de cet écran est pilotée par ce prochain
/// événement plutôt que par un délai fixe côté app.
class SerieIntroScreen extends StatelessWidget {
  const SerieIntroScreen({super.key});

  /// La TV fait défiler les thèmes avant de dévoiler le bon — même valeur que
  /// host/display-animations.js:DUREE_MACHINE_A_SOUS_MS, pour ne pas l'annoncer avant elle.
  static const _delaiThemeSurprise = Duration(milliseconds: 2200);

  @override
  Widget build(BuildContext context) {
    final game = context.watch<GameConnection>();
    final serieIntro = game.serieIntro;
    // Thèmes votés : déjà dévoilés par le tirage du lobby, aucun suspense à ménager.
    final surprise = (serieIntro?.tags.isNotEmpty ?? false) && game.votesDecompte?.themesRetenus == null;

    return GameCard(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Text('Prochaine série', style: Theme.of(context).textTheme.bodyMedium)
              .animate()
              .fadeIn(duration: BlindifyMotion.fast),
          const SizedBox(height: 12),
          Text(
            serieIntro != null ? 'Série ${lettreSerie(serieIntro.serieIndex)}' : '',
            style: Theme.of(context).textTheme.displaySmall,
            textAlign: TextAlign.center,
          ).animate().fadeIn(delay: 100.ms).scale(begin: const Offset(0.6, 0.6), curve: BlindifyMotion.bounce),
          const SizedBox(height: 8),
          Text(
            serieIntro != null ? libelleTheme(serieIntro.tags) : '',
            style: Theme.of(context).textTheme.titleMedium,
            textAlign: TextAlign.center,
          ).animate().fadeIn(delay: surprise ? _delaiThemeSurprise : 300.ms, duration: BlindifyMotion.normal).slideY(begin: 0.3),
          // Refonte UI (lot 3) : écart avec le joueur devant (si activé pour la partie).
          const SizedBox(height: 24),
          const CarteEcart(),
        ],
      ),
    );
  }
}
