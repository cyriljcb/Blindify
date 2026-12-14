using Blindify.Domain.Entities;

namespace Blindify.Application.Rounds;

/// <summary>Navigation dans la progression série/round courante d'une GameSession.</summary>
public static class GameSessionNavigation
{
    public static Series SerieCourante(this GameSession session) => session.SeriesList[session.SerieCouranteIndex];

    public static Round? RoundCourant(this GameSession session)
    {
        // Lobby sans configuration encore soumise (voir GameHub.ConfigurerPartie) — SeriesList est
        // vide jusqu'au premier appel, un état désormais atteignable (CreateGame ne configure plus
        // rien) qui ne l'était pas avant le retour utilisateur du 2026-08-24.
        if (session.SeriesList.Count == 0) return null;

        var serie = session.SerieCourante();
        return session.RoundCourantIndex >= 0 && session.RoundCourantIndex < serie.Rounds.Count
            ? serie.Rounds[session.RoundCourantIndex]
            : null;
    }

    /// <summary>Score d'équipe = moyenne des scores de ses membres, arrondie (0 pour une équipe vide) —
    /// voir architecture.md section 8. Décision utilisateur (review fonctionnelle 2026-12-12) : la somme
    /// avantageait mécaniquement l'équipe la plus nombreuse. Les membres partis (QuitterPartie) comptent
    /// toujours : leurs points ont été marqués pour l'équipe.</summary>
    public static IEnumerable<(Team Team, int Score)> ScoresParEquipe(this GameSession session) =>
        session.Teams.Select(team =>
        {
            var scores = session.Players.Where(p => p.TeamId == team.Id).Select(p => p.Score).ToList();
            return (team, scores.Count == 0 ? 0 : (int)Math.Round(scores.Average(), MidpointRounding.AwayFromZero));
        });
}
