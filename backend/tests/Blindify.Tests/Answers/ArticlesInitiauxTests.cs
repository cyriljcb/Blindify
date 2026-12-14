using Blindify.Application.Answers;
using Blindify.Domain.Configuration;

namespace Blindify.Tests.Answers;

/// <summary>Review fonctionnelle 2026-12-12 — article de tête facultatif dans les réponses tapées et
/// en Première lettre.</summary>
public class ArticlesInitiauxTests
{
    private readonly AnswerMatcher _matcher = new();

    [Theory]
    [InlineData("Beatles", "The Beatles")]
    [InlineData("Rolling Stones", "The Rolling Stones")]
    [InlineData("Black Eyed Peas", "The Black Eyed Peas")]
    [InlineData("Rita Mitsouko", "Les Rita Mitsouko")]
    [InlineData("Compagnie Créole", "La Compagnie Créole")]
    [InlineData("Aventurier", "L'Aventurier")]
    [InlineData("The Final Countdown", "Final Countdown")]
    public void EstCorrecte_SansOuAvecArticle_EstAcceptee(string reponse, string attendu)
    {
        Assert.True(_matcher.EstCorrecte(reponse, attendu, new GameConfig()));
    }

    [Theory]
    [InlineData("The", "The Beatles")]
    [InlineData("Stones", "The Rolling Stones")]
    public void EstCorrecte_ArticleSeulOuReponseIncomplete_ResteRejetee(string reponse, string attendu)
    {
        Assert.False(_matcher.EstCorrecte(reponse, attendu, new GameConfig()));
    }

    // Article omis + faute de frappe sur un nom très court : le nom sans article (« cure », 4 car.)
    // ne doit pas hériter de la tolérance d'une faute que le nom complet refuse.
    [Theory]
    [InlineData("Pure", "The Cure", false)]
    [InlineData("Core", "The Cure", false)]
    [InlineData("Bois", "Les Rois", false)]
    [InlineData("Cure", "The Cure", true)]
    [InlineData("The Pure", "The Cure", true)]  // article présent : tolérance normale du nom complet
    [InlineData("Beatls", "The Beatles", true)] // nom restant assez long : une faute tolérée
    public void EstCorrecte_ArticleOmisSurNomCourt_ExigeLExact(string reponse, string attendu, bool attendue)
    {
        Assert.Equal(attendue, _matcher.EstCorrecte(reponse, attendu, new GameConfig()));
    }

    [Theory]
    [InlineData("t", "the beatles", true)]
    [InlineData("b", "the beatles", true)]
    [InlineData("r", "les rita mitsouko", true)]
    [InlineData("a", "l aventurier", true)]
    [InlineData("x", "the beatles", false)]
    [InlineData("a", "abba", true)]
    public void PremiereLettreCorrespond(string reponse, string attendu, bool attenduResultat)
    {
        Assert.Equal(attenduResultat, ArticlesInitiaux.PremiereLettreCorrespond(reponse, attendu));
    }

    [Theory]
    [InlineData("the beatles", "beatles")]
    [InlineData("la", null)]
    [InlineData("lamour", null)]
    [InlineData("theme", null)]
    public void Retirer(string texte, string? attendu)
    {
        Assert.Equal(attendu, ArticlesInitiaux.Retirer(texte));
    }
}
