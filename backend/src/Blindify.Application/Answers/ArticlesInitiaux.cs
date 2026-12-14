namespace Blindify.Application.Answers;

/// <summary>Article en tête d'un texte DÉJÀ normalisé (AnswerMatcher.Normaliser : minuscules, sans
/// accents, ponctuation remplacée par des espaces — « L'Amour » devient « l amour »). Review
/// fonctionnelle 2026-12-12 : « Beatles » était refusé pour « The Beatles » (4 caractères d'écart pour
/// une tolérance de 2), et en Première lettre seul « T » était accepté. Liste volontairement courte :
/// « a »/« un »/« une » couperaient de vrais noms (a-ha, Une Belle Histoire n'a pas d'article à omettre).</summary>
public static class ArticlesInitiaux
{
    private static readonly string[] Articles = ["the", "le", "la", "les", "l"];

    /// <summary>Le texte sans son article de tête, ou null s'il n'en a pas (ou s'il ne reste rien).</summary>
    public static string? Retirer(string normalise)
    {
        foreach (var article in Articles)
        {
            if (normalise.Length > article.Length + 1
                && normalise.StartsWith(article, StringComparison.Ordinal)
                && normalise[article.Length] == ' ')
            {
                return normalise[(article.Length + 1)..].TrimStart();
            }
        }
        return null;
    }

    /// <summary>Première lettre acceptée pour un texte normalisé : celle du texte complet, et celle du
    /// texte sans article (« The Beatles » : T ou B).</summary>
    public static bool PremiereLettreCorrespond(string reponseNormalisee, string attenduNormalise)
    {
        if (reponseNormalisee.Length == 0 || attenduNormalise.Length == 0) return false;
        if (reponseNormalisee[0] == attenduNormalise[0]) return true;
        var sansArticle = Retirer(attenduNormalise);
        return sansArticle is { Length: > 0 } && reponseNormalisee[0] == sansArticle[0];
    }
}
