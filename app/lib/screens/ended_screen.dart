import 'dart:async';
import 'dart:math';

import 'package:confetti/confetti.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';

import '../models/score_update.dart';
import '../motion.dart';
import '../services/game_connection.dart';
import '../theme.dart';
import '../widgets/game_card.dart';
import '../widgets/player_avatar.dart';
import '../widgets/quitter_salon.dart';

class EndedScreen extends StatefulWidget {
  const EndedScreen({super.key});

  @override
  State<EndedScreen> createState() => _EndedScreenState();
}

class _EndedScreenState extends State<EndedScreen> {
  late final ConfettiController _confetti;

  /// Review fonctionnelle 2026-12-12 : la TV dévoile les titres un par un (host/main.js:
  /// DUREE_AFFICHAGE_TITRE_MS) pendant que le téléphone les montrait tous d'un coup — même rythme ici,
  /// dans le même ordre (celui du serveur), pour ne pas gâcher la remise des titres.
  static const _dureeParTitre = Duration(milliseconds: 4000);

  /// Le podium se dévoile d'abord sur la TV : le classement reste masqué ici pendant ce temps. Même
  /// valeur que DUREE_PODIUM_MS (host/main.js et host/display-animations.js).
  static const _dureePodium = Duration(milliseconds: 8000);
  Timer? _minuteurPodium;
  bool _podiumPasse = false;
  Timer? _minuteurTitres;
  int _titresVisibles = 1;

  @override
  void initState() {
    super.initState();
    // Fin de partie = toujours une occasion de fête, contrairement à un round classique où
    // seule une bonne réponse déclenche les confettis (voir RoundEndedScreen) — pas de condition
    // ici, tout le monde a fini la partie.
    _confetti = ConfettiController(duration: const Duration(milliseconds: 1400));
    _minuteurPodium = Timer(_dureePodium, _devoilerClassement);
  }

  void _devoilerClassement() {
    if (!mounted) return;
    setState(() => _podiumPasse = true);
    _confetti.play();
    _minuteurTitres = Timer.periodic(_dureeParTitre, (t) {
      if (!mounted) return;
      final total = context.read<GameConnection>().finalTitres.length;
      if (_titresVisibles >= total) {
        t.cancel();
        return;
      }
      setState(() => _titresVisibles++);
    });
  }

  @override
  void dispose() {
    _minuteurPodium?.cancel();
    _minuteurTitres?.cancel();
    _confetti.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final game = context.watch<GameConnection>();
    final scores = game.finalScores;

    if (scores == null) {
      return const Center(child: Text('Partie terminée.'));
    }
    if (!_podiumPasse) return const _AttentePodium();

    final joueurs = [...scores.joueurs]..sort((a, b) => b.score.compareTo(a.score));
    final equipes = scores.equipes == null || scores.equipes!.isEmpty
        ? null
        : ([...scores.equipes!]..sort((a, b) => b.score.compareTo(a.score)));
    final monEquipe = joueurs.where((j) => j.playerId == game.playerId).firstOrNull?.teamId;
    final titres = game.finalTitres.take(_titresVisibles).toList();

    final lignes = <Widget>[];
    var ordre = 0;
    Widget entree(Widget w) => w
        .animate(delay: Duration(milliseconds: 120 * ordre++))
        .fadeIn(duration: BlindifyMotion.normal)
        .slideY(begin: 0.3, curve: BlindifyMotion.pop);

    // Review fonctionnelle 2026-12-12 : en mode équipes, ce sont les équipes qui gagnent — elles
    // passent en tête, le classement individuel suit à titre de détail.
    if (equipes != null) {
      lignes.add(_Intertitre(icone: Icons.groups_rounded, texte: 'Équipes'));
      for (final e in equipes) {
        lignes.add(entree(_LigneClassement(
          id: e.teamId,
          nom: e.teamId == monEquipe ? '${e.nom} (ton équipe)' : e.nom,
          score: e.score,
          rang: rangAvecEgalites(equipes.map((x) => x.score), e.score),
          estMoi: e.teamId == monEquipe,
        )));
      }
      lignes.add(_Intertitre(icone: Icons.person_rounded, texte: 'Joueurs'));
    }
    for (final j in joueurs) {
      lignes.add(entree(_LigneClassement(
        id: j.playerId,
        nom: j.playerId == game.playerId ? '${j.nom} (toi)' : j.nom,
        score: j.score,
        rang: rangAvecEgalites(joueurs.map((x) => x.score), j.score),
        estMoi: j.playerId == game.playerId,
        compacte: equipes != null,
      )));
    }

    if (titres.isNotEmpty) {
      lignes.add(const _Intertitre(icone: Icons.military_tech_rounded, texte: 'Titres de la partie'));
      for (final titre in titres) {
        final estAMoi = game.playerId != null && titre.playerIds.contains(game.playerId);
        lignes.add(Container(
          key: ValueKey('titre-${titre.code}'),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            color: estAMoi ? BlindifyColors.mustard.withValues(alpha: 0.15) : BlindifyColors.surfaceAlt,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: estAMoi ? BlindifyColors.mustard : BlindifyColors.ink, width: estAMoi ? 3 : 1),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(titre.libelle, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              const SizedBox(height: 2),
              Text(titre.description, style: Theme.of(context).textTheme.bodySmall),
              const SizedBox(height: 4),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: titre.playerIds
                    .map((id) => joueurs.where((j) => j.playerId == id).map((j) => j.nom).firstOrNull ?? id)
                    .map((nom) => Chip(
                          label: Text(nom, style: const TextStyle(fontSize: 12)),
                          visualDensity: VisualDensity.compact,
                          materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ))
                    .toList(),
              ),
            ],
          ),
        ).animate().fadeIn(duration: BlindifyMotion.normal).slideY(begin: 0.2, curve: BlindifyMotion.pop));
      }
      if (_titresVisibles < game.finalTitres.length) {
        lignes.add(Text('Titre suivant sur l\'écran...',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(fontStyle: FontStyle.italic)));
      }
    }

    return Stack(
      alignment: Alignment.topCenter,
      children: [
        GameCard(
          accentColor: BlindifyColors.mustard,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(Icons.emoji_events_rounded, size: 30, color: BlindifyColors.mustard)
                      .animate()
                      .scale(begin: Offset.zero, duration: BlindifyMotion.slow, curve: BlindifyMotion.bounce),
                  const SizedBox(width: 8),
                  Text('Partie terminée', style: Theme.of(context).textTheme.headlineSmall),
                ],
              ),
              const SizedBox(height: 16),
              Expanded(
                child: ListView.separated(
                  itemCount: lignes.length,
                  separatorBuilder: (context, index) => const SizedBox(height: 8),
                  itemBuilder: (context, index) => lignes[index],
                ),
              ),
              // Audit 2026-11-10 : la seule sortie était cachée dans les réglages. Le host peut aussi
              // relancer la partie (« Rejouer ») : rester sur cet écran suffit pour la suivante.
              const SizedBox(height: 8),
              Text(
                'Le host peut relancer une partie avec le même code — reste ici pour rejouer.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(fontStyle: FontStyle.italic),
              ),
              TextButton.icon(
                onPressed: () => confirmerQuitterSalon(context),
                icon: const Icon(Icons.logout_rounded, size: 18),
                label: const Text('Rejoindre une autre partie'),
                style: TextButton.styleFrom(foregroundColor: BlindifyColors.coral),
              ),
            ],
          ),
        ),
        Align(
          alignment: Alignment.topCenter,
          child: ConfettiWidget(
            confettiController: _confetti,
            blastDirection: pi / 2,
            blastDirectionality: BlastDirectionality.explosive,
            numberOfParticles: 40,
            maxBlastForce: 22,
            minBlastForce: 10,
            gravity: 0.35,
            shouldLoop: false,
            colors: const [BlindifyColors.mustard, BlindifyColors.good, BlindifyColors.cobalt, BlindifyColors.coral],
          ),
        ),
      ],
    );
  }
}

/// Pendant le podium de la TV : rien ici ne doit dévoiler le gagnant.
class _AttentePodium extends StatelessWidget {
  const _AttentePodium();

  @override
  Widget build(BuildContext context) {
    return GameCard(
      accentColor: BlindifyColors.mustard,
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.emoji_events_rounded, size: 72, color: BlindifyColors.mustard)
                .animate()
                .scale(begin: Offset.zero, duration: BlindifyMotion.slow, curve: BlindifyMotion.bounce),
            const SizedBox(height: 16),
            Text('Partie terminée', style: Theme.of(context).textTheme.headlineSmall, textAlign: TextAlign.center),
            const SizedBox(height: 8),
            Text('Le podium, c\'est sur l\'écran !', style: Theme.of(context).textTheme.titleMedium, textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}

class _Intertitre extends StatelessWidget {
  const _Intertitre({required this.icone, required this.texte});

  final IconData icone;
  final String texte;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        children: [
          Icon(icone, size: 22, color: BlindifyColors.mustard),
          const SizedBox(width: 6),
          Text(texte, style: Theme.of(context).textTheme.titleMedium),
        ],
      ),
    );
  }
}

/// Ligne du classement final. rang : avec ex æquo (deux joueurs à égalité partagent la médaille).
/// estMoi : sa propre ligne (ou son équipe) mise en évidence — review fonctionnelle 2026-12-12.
class _LigneClassement extends StatelessWidget {
  const _LigneClassement({
    required this.id,
    required this.nom,
    required this.score,
    required this.rang,
    this.estMoi = false,
    this.compacte = false,
  });

  final String id;
  final String nom;
  final int score;
  final int rang;
  final bool estMoi;

  /// Joueurs sous le classement par équipes : sans mise en scène de podium.
  final bool compacte;

  @override
  Widget build(BuildContext context) {
    final estTop3 = !compacte && rang < 3;
    final couleurMedaille = !estTop3
        ? BlindifyColors.ink
        : switch (rang) {
            0 => const Color(0xFFD4AF37),
            1 => const Color(0xFFB8B8C8),
            _ => const Color(0xFFCD7F32),
          };
    final couleurBord = estMoi ? BlindifyColors.mustard : couleurMedaille;

    return Container(
      padding: EdgeInsets.symmetric(horizontal: 14, vertical: estTop3 ? 14 : 10),
      decoration: BoxDecoration(
        color: estMoi
            ? BlindifyColors.mustard.withValues(alpha: 0.18)
            : estTop3
                ? couleurMedaille.withValues(alpha: 0.12)
                : BlindifyColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: couleurBord, width: estTop3 || estMoi ? 3 : 2),
        boxShadow: estTop3 ? hardShadow(couleurMedaille, offset: 4) : null,
      ),
      child: Row(
        children: [
          PlayerAvatar(id: id, nom: nom, medaille: compacte ? null : rang, size: estTop3 ? 40 : 34),
          const SizedBox(width: 12),
          Expanded(
            child: Text(nom, style: TextStyle(fontWeight: estMoi ? FontWeight.w800 : FontWeight.w700, fontSize: estTop3 ? 17 : 15)),
          ),
          Text('$score', style: TextStyle(fontWeight: FontWeight.w800, fontSize: estTop3 ? 20 : 16)),
        ],
      ),
    );
  }
}
