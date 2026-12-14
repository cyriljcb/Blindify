namespace Blindify.Api.Contracts;

/// <summary>RoundId (review fonctionnelle 2026-12-12) : round révélé que le host corrige — sans lui, la
/// correction visait le round COURANT, donc le round suivant si l'enchaînement l'avait déjà lancé.
/// Null = ancien comportement (round courant).</summary>
public record ValidateAnswerManuallyRequestDto(string PlayerId, bool EstCorrecte, Guid? RoundId = null);

/// <summary>Envoyé au seul joueur concerné après une correction manuelle du host (review fonctionnelle
/// 2026-12-12) : son écran de résultat affichait toujours « Mauvaise réponse » alors que son score
/// changeait.</summary>
public record ReponseCorrigeeDto(Guid RoundId, string PlayerId, bool EstCorrecte, int Points);
