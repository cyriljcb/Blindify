import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';

import '../models/score_update.dart';
import '../motion.dart';
import '../services/game_connection.dart';
import '../theme.dart';
import '../widgets/player_avatar.dart';

class LeaderboardOverlay extends StatelessWidget {
  const LeaderboardOverlay({super.key});

  @override
  Widget build(BuildContext context) {
    final game = context.watch<GameConnection>();
    final leaderboard = game.leaderboard;

    return Positioned.fill(
      child: ColoredBox(
        color: Colors.black.withValues(alpha: 0.7),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 400, maxHeight: 520),
            child: Container(
              margin: const EdgeInsets.all(24),
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: BlindifyColors.surface,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: BlindifyColors.ink, width: 3),
                boxShadow: hardShadow(BlindifyColors.cobalt, offset: 7),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.leaderboard_rounded, size: 24, color: BlindifyColors.mustard),
                      const SizedBox(width: 8),
                      Expanded(child: Text('Tableau général', style: Theme.of(context).textTheme.headlineSmall)),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (leaderboard != null) Flexible(child: _ScoreList(scores: leaderboard)),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: () => context.read<GameConnection>().closeLeaderboard(),
                    child: const Text('Fermer'),
                  ),
                ],
              ),
            )
                // Une seule State par apparition (voir main.dart : ce widget n'est monté que quand
                // showLeaderboard passe à true, démonté ensuite) — le pop ne rejoue donc jamais tant
                // que le panneau reste ouvert (ScoreUpdate, etc. n'y touchent pas).
                .animate()
                .fadeIn(duration: BlindifyMotion.fast)
                .scale(begin: const Offset(0.85, 0.85), curve: BlindifyMotion.bounce),
          ),
        ),
      ),
    );
  }
}

class _ScoreList extends StatelessWidget {
  const _ScoreList({required this.scores});

  final ScoreUpdate scores;

  @override
  Widget build(BuildContext context) {
    final game = context.read<GameConnection>();
    final joueurs = [...scores.joueurs]..sort((a, b) => b.score.compareTo(a.score));
    final equipes = scores.equipes == null ? null : ([...scores.equipes!]..sort((a, b) => b.score.compareTo(a.score)));
    final scoresJoueurs = joueurs.map((j) => j.score);
    final monEquipe = joueurs.where((j) => j.playerId == game.playerId).firstOrNull?.teamId;

    // Review fonctionnelle 2026-12-12 : rangs ex æquo, sa propre ligne mise en évidence, et en mode
    // équipes les équipes d'abord (ce sont elles qui gagnent).
    final lignesJoueurs = [
      for (var i = 0; i < joueurs.length; i++)
        _ScoreRow(
          id: joueurs[i].playerId,
          nom: joueurs[i].playerId == game.playerId ? '${joueurs[i].nom} (toi)' : joueurs[i].nom,
          score: joueurs[i].score,
          rang: rangAvecEgalites(scoresJoueurs, joueurs[i].score),
          ordre: i,
          estMoi: joueurs[i].playerId == game.playerId,
        ),
    ];

    return ListView(
      shrinkWrap: true,
      children: [
        if (equipes != null && equipes.isNotEmpty) ...[
          Text('ÉQUIPES', style: Theme.of(context).textTheme.titleSmall),
          const SizedBox(height: 8),
          for (var i = 0; i < equipes.length; i++)
            _ScoreRow(
              id: equipes[i].teamId,
              nom: equipes[i].teamId == monEquipe ? '${equipes[i].nom} (ton équipe)' : equipes[i].nom,
              score: equipes[i].score,
              rang: rangAvecEgalites(equipes.map((e) => e.score), equipes[i].score),
              ordre: i,
              estMoi: equipes[i].teamId == monEquipe,
            ),
          const Divider(),
          Text('JOUEURS', style: Theme.of(context).textTheme.titleSmall),
          const SizedBox(height: 8),
        ],
        ...lignesJoueurs,
      ],
    );
  }
}

class _ScoreRow extends StatelessWidget {
  const _ScoreRow({required this.id, required this.nom, required this.score, required this.rang, required this.ordre, this.estMoi = false});

  final String id;
  final String nom;
  final int score;
  final int rang;
  final int ordre;
  final bool estMoi;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 2),
      padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 6),
      decoration: estMoi
          ? BoxDecoration(
              color: BlindifyColors.mustard.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: BlindifyColors.mustard, width: 2),
            )
          : null,
      child: Row(
        children: [
          PlayerAvatar(id: id, nom: nom, medaille: rang, size: 30),
          const SizedBox(width: 10),
          Expanded(child: Text(nom, style: const TextStyle(fontWeight: FontWeight.w600))),
          Text('$score', style: const TextStyle(fontWeight: FontWeight.w800)),
        ],
      ),
    ).animate(delay: Duration(milliseconds: 40 * ordre)).fadeIn(duration: BlindifyMotion.fast).slideX(begin: -0.15);
  }
}
