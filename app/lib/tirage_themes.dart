/// Instant où la TV arrête chaque thème du tirage, dans l'ordre des séries. Doit rester identique à
/// host/display-animations.js:instantsTirage : le téléphone annonce « ton thème est pris » au même
/// moment que l'écran public, jamais avant.
List<Duration> instantsTirage(int nombreRetenus, {required bool sansTirage}) {
  if (sansTirage) {
    return [for (var k = 0; k < nombreRetenus; k++) Duration(milliseconds: 900 + k * 600)];
  }
  if (nombreRetenus == 0) return const [];
  final suivant = (12000 ~/ nombreRetenus).clamp(1200, 2300);
  return [for (var k = 0; k < nombreRetenus; k++) Duration(milliseconds: 4200 + k * suivant)];
}
