import 'package:app/models/round_ended.dart';
import 'package:app/models/score_update.dart';
import 'package:app/services/decouverte_serveur.dart';
import 'package:flutter_test/flutter_test.dart';

/// Review fonctionnelle 2026-12-12.
void main() {
  group('normaliserUrlServeur', () {
    test('ajoute schéma et port à une IP nue', () {
      expect(normaliserUrlServeur(' 192.168.1.20 '), 'http://192.168.1.20:5000');
    });
    test('ajoute le port à un nom sans port', () {
      expect(normaliserUrlServeur('http://pi.local/'), 'http://pi.local:5000');
    });
    test('laisse une URL complète intacte', () {
      expect(normaliserUrlServeur('http://pi.local:5000'), 'http://pi.local:5000');
      expect(normaliserUrlServeur('http://10.0.0.2:8080'), 'http://10.0.0.2:8080');
    });
    test('chaîne vide inchangée', () {
      expect(normaliserUrlServeur('  '), '');
    });
  });

  test('estAdresseLocaleAuPoste', () {
    expect(estAdresseLocaleAuPoste('http://localhost:5000'), isTrue);
    expect(estAdresseLocaleAuPoste('http://127.0.0.1:5000'), isTrue);
    expect(estAdresseLocaleAuPoste('http://pi.local:5000'), isFalse);
  });

  test('rangAvecEgalites : deux ex æquo partagent la place', () {
    final scores = [300, 200, 200, 100];
    expect(scores.map((s) => rangAvecEgalites(scores, s)).toList(), [0, 1, 1, 3]);
  });

  test('RoundEnded.avecResultat remplace seulement le joueur corrigé', () {
    final round = RoundEnded.fromJson({
      'trackId': 't', 'title': 'T', 'artist': 'A', 'cible': 'Titre', 'film': '', 'roundId': 'r1',
      'resultats': [
        {'playerId': 'p1', 'reponse': 'tittre', 'estCorrecte': false, 'points': -50},
        {'playerId': 'p2', 'reponse': 'x', 'estCorrecte': false, 'points': -50},
      ],
    });
    final p1 = round.resultats.first.corrigee(estCorrecte: true, points: 80);
    final corrige = round.avecResultat(p1);
    expect(corrige.roundId, 'r1');
    expect(corrige.resultats[0].estCorrecte, isTrue);
    expect(corrige.resultats[0].reponse, 'tittre');
    expect(corrige.resultats[1].points, -50);
  });
}
