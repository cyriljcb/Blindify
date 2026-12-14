import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';

import '../models/vote_themes.dart';
import '../motion.dart';
import '../services/game_connection.dart';
import '../services/haptique.dart';
import '../theme.dart';
import '../tirage_themes.dart';
import 'serie_badge.dart';

/// Retour utilisateur (2026-10-17) — vote des thèmes au lobby : chaque joueur choisit jusqu'à
/// `votesParJoueur` thèmes ; chaque toucher renvoie la sélection complète au serveur
/// (GameConnection.voterThemes). Le nombre de voix par thème est affiché, jamais qui a voté quoi.
///
/// Pendant le tirage, les thèmes retenus ne sont marqués qu'au moment où la TV les arrête
/// (instantsTirage) : le téléphone ne doit pas dévoiler le résultat avant elle.
class VoteThemesPanel extends StatefulWidget {
  const VoteThemesPanel({super.key});

  @override
  State<VoteThemesPanel> createState() => _VoteThemesPanelState();
}

class _VoteThemesPanelState extends State<VoteThemesPanel> {
  final _tires = <String>[];
  final _minuteurs = <Timer>[];
  String? _cleTirage;
  bool _premierPassage = true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _suivreTirage(context.watch<GameConnection>());
  }

  @override
  void dispose() {
    _annulerMinuteurs();
    super.dispose();
  }

  void _annulerMinuteurs() {
    for (final m in _minuteurs) {
      m.cancel();
    }
    _minuteurs.clear();
  }

  void _suivreTirage(GameConnection game) {
    final VotesThemesDecompte? decompte = game.votesDecompte;
    final retenus = decompte?.themesRetenus ?? const <String>[];
    final cle = retenus.isEmpty ? null : retenus.join('|');
    final dejaTire = _premierPassage;
    _premierPassage = false;
    if (cle == _cleTirage) return;
    _cleTirage = cle;
    _annulerMinuteurs();
    _tires.clear();
    if (cle == null) return;
    // Panneau affiché après coup (retour au salon) : le tirage est déjà passé.
    if (dejaTire) {
      _tires.addAll(retenus);
      return;
    }
    final instants = instantsTirage(retenus.length, sansTirage: retenus.length >= decompte!.themesDistincts);
    for (var k = 0; k < retenus.length; k++) {
      _minuteurs.add(Timer(instants[k], () {
        if (!mounted) return;
        setState(() => _tires.add(retenus[k]));
        if (context.read<GameConnection>().voteThemes?.mesVotes.contains(retenus[k]) ?? false) Haptique.themeTire();
      }));
    }
  }

  @override
  Widget build(BuildContext context) {
    final game = context.watch<GameConnection>();
    final vote = game.voteThemes;
    if (vote == null) return const SizedBox.shrink();

    final decompte = game.votesDecompte;
    final choisis = vote.mesVotes;
    final complet = choisis.length >= vote.votesParJoueur;
    final textTheme = Theme.of(context).textTheme;

    final nombreRetenus = decompte?.themesRetenus?.length ?? 0;
    final miensTires = _tires.where(choisis.contains).map((t) => libelleTheme([t])).toList();

    final statut = !vote.ouvert
        ? nombreRetenus > 0
            ? _tires.length < nombreRetenus
                ? 'Tirage en cours — regarde l\'écran !'
                : 'Les thèmes de la partie sont tirés !'
            : 'Vote clos — le host prépare la partie.'
        : '${choisis.length}/${vote.votesParJoueur} choisi${choisis.length > 1 ? 's' : ''}'
            '${decompte != null ? ' · ${decompte.votants.length}/${game.players.length} ont voté' : ''}';

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: BlindifyColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: BlindifyColors.ink, width: 2),
        boxShadow: hardShadow(BlindifyColors.cobalt, offset: 4),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            vote.ouvert ? 'VOTE POUR TES THÈMES (${vote.votesParJoueur} MAX)' : 'THÈMES VOTÉS',
            style: textTheme.titleSmall,
          ),
          const SizedBox(height: 4),
          Text(statut, style: textTheme.bodySmall?.copyWith(color: BlindifyColors.inkDim)),
          if (miensTires.isNotEmpty)
            Padding(
              key: ValueKey('miens-${miensTires.length}'),
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                miensTires.length == 1 ? 'Ton thème est pris : ${miensTires.single} !' : 'Tes thèmes sont pris : ${miensTires.join(', ')} !',
                style: textTheme.titleMedium?.copyWith(color: BlindifyColors.mustard),
              )
                  .animate()
                  .fadeIn(duration: BlindifyMotion.fast)
                  .scale(begin: const Offset(0.6, 0.6), duration: BlindifyMotion.slow, curve: BlindifyMotion.bounce),
            ),
          const SizedBox(height: 10),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 190),
            child: SingleChildScrollView(
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final theme in vote.themes)
                    _ChipTheme(
                      libelle: libelleTheme([theme]),
                      voix: decompte?.nombrePour(theme) ?? 0,
                      selectionne: choisis.contains(theme),
                      tire: _tires.contains(theme),
                      actif: vote.ouvert && !game.voteEnvoiEnCours && (choisis.contains(theme) || !complet),
                      onTap: () {
                        final nouveaux = choisis.contains(theme)
                            ? choisis.where((t) => t != theme).toList()
                            : [...choisis, theme];
                        context.read<GameConnection>().voterThemes(nouveaux);
                      },
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ChipTheme extends StatelessWidget {
  const _ChipTheme({
    required this.libelle,
    required this.voix,
    required this.selectionne,
    required this.tire,
    required this.actif,
    required this.onTap,
  });

  final String libelle;
  final int voix;
  final bool selectionne;

  /// Retenu pour la partie, et déjà arrêté par la TV.
  final bool tire;
  final bool actif;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fond = selectionne ? BlindifyColors.mustard : BlindifyColors.surface;
    final encre = selectionne ? BlindifyColors.bg : BlindifyColors.ink;

    final pastille = Opacity(
      opacity: actif || selectionne || tire ? 1 : 0.45,
      child: GestureDetector(
        onTap: actif ? onTap : null,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: fond,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: tire ? BlindifyColors.coral : BlindifyColors.ink, width: tire ? 3 : 2),
            boxShadow: selectionne ? hardShadow(BlindifyColors.ink, offset: 3) : null,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (selectionne) ...[
                Icon(Icons.check_rounded, size: 16, color: encre),
                const SizedBox(width: 4),
              ],
              Text(libelle, style: TextStyle(fontWeight: FontWeight.w700, color: encre)),
              if (voix > 0) ...[
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                  decoration: BoxDecoration(
                    color: selectionne ? BlindifyColors.bg : BlindifyColors.cobalt,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    '$voix',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: selectionne ? BlindifyColors.mustard : BlindifyColors.ink,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
    // target : rebond joué une seule fois, au passage de tire à true.
    return pastille
        .animate(target: tire ? 1 : 0)
        .scale(begin: const Offset(1, 1), end: const Offset(1.18, 1.18), duration: 180.ms, curve: Curves.easeOut)
        .then()
        .scale(begin: const Offset(1, 1), end: const Offset(0.85, 0.85), duration: 450.ms, curve: BlindifyMotion.bounce);
  }
}
