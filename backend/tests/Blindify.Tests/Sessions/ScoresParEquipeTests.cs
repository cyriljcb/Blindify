using Blindify.Application.Rounds;
using Blindify.Domain.Configuration;
using Blindify.Domain.Entities;

namespace Blindify.Tests.Sessions;

/// <summary>Décision utilisateur (review fonctionnelle 2026-12-12) : score d'équipe = moyenne des
/// membres, pour ne plus avantager l'équipe la plus nombreuse.</summary>
public class ScoresParEquipeTests
{
    [Fact]
    public void ScoreDEquipe_EstLaMoyenneArrondieDesMembres()
    {
        var session = new GameSession { Id = "ABCD", HostSecret = "s", ModeEquipe = true, Config = new GameConfig() };
        session.Teams.Add(new Team { Id = "rouge", Nom = "Rouge" });
        session.Teams.Add(new Team { Id = "bleu", Nom = "Bleu" });
        session.Teams.Add(new Team { Id = "vert", Nom = "Vert" });
        session.Players.Add(new Player { PlayerId = "a", Nom = "A", TeamId = "rouge", Score = 100 });
        session.Players.Add(new Player { PlayerId = "b", Nom = "B", TeamId = "rouge", Score = 100 });
        session.Players.Add(new Player { PlayerId = "c", Nom = "C", TeamId = "rouge", Score = 100 });
        session.Players.Add(new Player { PlayerId = "d", Nom = "D", TeamId = "bleu", Score = 150 });
        session.Players.Add(new Player { PlayerId = "e", Nom = "E", TeamId = "bleu", Score = 0 });
        session.Players.Add(new Player { PlayerId = "f", Nom = "F", TeamId = "bleu", Score = 1 });

        var scores = session.ScoresParEquipe().ToDictionary(e => e.Team.Id, e => e.Score);

        Assert.Equal(100, scores["rouge"]);
        Assert.Equal(50, scores["bleu"]); // 151 / 3 = 50,33
        Assert.Equal(0, scores["vert"]);  // équipe vide
    }
}
