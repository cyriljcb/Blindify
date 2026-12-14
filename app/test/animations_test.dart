import 'package:app/models/score_update.dart';
import 'package:app/models/vote_themes.dart';
import 'package:app/screens/ended_screen.dart';
import 'package:app/services/game_connection.dart';
import 'package:app/tirage_themes.dart';
import 'package:app/widgets/vote_themes_panel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

/// Mises en scène calées sur la TV (2026-12-14) : le téléphone ne dévoile jamais un résultat avant elle.
void main() {
  Widget monter(GameConnection game, Widget enfant) => ChangeNotifierProvider.value(
        value: game,
        child: MaterialApp(home: Scaffold(body: enfant)),
      );

  // Mêmes valeurs que host/display-animations.js:instantsTirage.
  test('instantsTirage', () {
    List<int> ms(int n, bool sansTirage) => instantsTirage(n, sansTirage: sansTirage).map((d) => d.inMilliseconds).toList();
    expect(ms(3, false), [4200, 6500, 8800]);
    expect(ms(8, false).take(3), [4200, 5700, 7200]);
    expect(ms(20, false).take(2), [4200, 5400]);
    expect(ms(3, true), [900, 1500, 2100]);
    expect(ms(0, false), isEmpty);
  });

  testWidgets('tirage : mon thème est annoncé quand la TV l\'arrête, pas avant', (tester) async {
    VotesThemesDecompte decompte(List<String>? retenus) => VotesThemesDecompte(
          ouvert: retenus == null,
          votes: [for (final t in ['rock', 'rap', 'pop']) VoteThemeCompte(theme: t, nombre: 1)],
          votants: const [],
          themesDistincts: 3,
          themesRetenus: retenus,
        );
    final game = GameConnection()
      ..voteThemes = VoteThemesEtat(ouvert: true, votesParJoueur: 2, themes: ['rock', 'rap', 'pop'], mesVotes: ['rap'])
      ..votesDecompte = decompte(null);
    await tester.pumpWidget(monter(game, const VoteThemesPanel()));

    game.voteThemes!.ouvert = false;
    game.votesDecompte = decompte(['rock', 'rap']);
    // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
    game.notifyListeners();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 6400)); // « rock » est arrêté, pas encore « rap »
    expect(find.textContaining('Ton thème est pris'), findsNothing);
    expect(find.textContaining('Tirage en cours'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('Ton thème est pris : Rap !'), findsOneWidget);
    expect(find.textContaining('sont tirés'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('fin de partie : classement masqué pendant le podium de la TV', (tester) async {
    final game = GameConnection()
      ..finalScores = ScoreUpdate.fromJson({
        'joueurs': [
          {'playerId': 'p1', 'nom': 'Alice', 'score': 300},
          {'playerId': 'p2', 'nom': 'Bob', 'score': 100},
        ],
      });
    await tester.pumpWidget(monter(game, const EndedScreen()));
    await tester.pump(const Duration(milliseconds: 7900));
    expect(find.text('Alice'), findsNothing);
    expect(find.textContaining('podium'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Alice'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
