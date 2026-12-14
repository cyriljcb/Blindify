using Blindify.Application.Answers;
using Blindify.Application.Jokers;
using Blindify.Application.Qcm;
using Blindify.Application.Scoring;
using Blindify.Domain.Configuration;
using Blindify.Domain.Entities;
using Blindify.Domain.Enums;
using Blindify.Domain.Jokers;

namespace Blindify.Application.Rounds;

public class RoundService(IScoringService scoring, IQcmGenerator qcmGenerator, IAnswerMatcher answerMatcher, IAnneeQcmGenerator anneeQcmGenerator, IJokerService jokerService) : IRoundService
{
    public List<Track> SelectionnerMorceaux(IReadOnlyList<Track> pool, IReadOnlyList<string> tags, int nombre, HashSet<string> dejaUtilises, Func<string, int>? playCount = null)
    {
        // Pas de repli sur le catalogue complet quand un thème est explicitement demandé (retour
        // utilisateur : "je veux vraiment n'avoir QUE ce thème" — un round recevait un morceau
        // sans aucun rapport faute de pool filtré suffisant, contredisant cette promesse). Si le
        // pool filtré est insuffisant, on retourne moins que `nombre` : l'appelant
        // (GameHub.CreateGame/StartBonusRound) détecte déjà ce cas et refuse plutôt que de jouer
        // hors-thème en silence.
        var candidats = FiltrerParTagsOuGenres(pool, tags)
            .Where(t => !dejaUtilises.Contains(t.Id))
            .ToList();

        var resultat = new List<Track>();
        var disponibles = new List<Track>(candidats);

        while (resultat.Count < nombre && disponibles.Count > 0)
        {
            var track = playCount is null
                ? disponibles[Random.Shared.Next(disponibles.Count)]
                : TirerPondere(disponibles, playCount);
            resultat.Add(track);
            dejaUtilises.Add(track.Id);
            disponibles.Remove(track);
        }

        return resultat;
    }

    /// <summary>Tirage pondéré favorisant les morceaux les moins joués. Poids = 1/(playCount+1)²,
    /// jamais nul : un morceau souvent joué reste tirable, juste beaucoup moins probable —
    /// pondération quadratique plutôt qu'une exclusion stricte (retour utilisateur du 2026-08-25,
    /// renforcée le 2026-09-13 : le poids linéaire d'origine ne dissuadait presque pas la
    /// réapparition d'un morceau qui vient d'être joué une seule fois, ex. juste après "Rejouer la
    /// partie" — écart de poids 1 vs 0.5 seulement, contre 1 vs 0.25 ici).</summary>
    private static Track TirerPondere(IReadOnlyList<Track> disponibles, Func<string, int> playCount)
    {
        var poids = disponibles.Select(t => 1.0 / Math.Pow(playCount(t.Id) + 1, 2)).ToList();
        var cible = Random.Shared.NextDouble() * poids.Sum();

        var cumul = 0.0;
        for (var i = 0; i < disponibles.Count; i++)
        {
            cumul += poids[i];
            if (cible < cumul) return disponibles[i];
        }

        return disponibles[^1]; // filet anti-arrondi flottant
    }

    public void DemarrerRound(Round round, Track track, IReadOnlyList<Track> catalogueComplet, IReadOnlyList<string> tags, GameConfig config, DateTimeOffset maintenant, bool? forcerAnnee = null)
    {
        round.DebutRound = maintenant;
        round.Cible = ChoisirCible(answerMatcher, round.Mode, track, config, tags, forcerAnnee);

        // V2, section 12.5 : la combinaison PremiereLettre + Année n'a pas de sens (pas de "première
        // lettre" d'un nombre) — ChoisirCible ne le sait pas (le mode y sert seulement à filtrer
        // Titre/Auteur), donc l'override se fait ici, après coup, comme pour Cible elle-même.
        round.Mode = ModeJouable(answerMatcher, round.Mode, round.Cible, track);

        if (round.Mode == RoundMode.Qcm && round.Cible == RoundCible.Annee)
        {
            round.AnneeOptions = anneeQcmGenerator.GenererOptions(track.Year!.Value, Random.Shared, config.NombreDistracteursQcm + 1);
        }
        else if (round.Mode == RoundMode.Qcm)
        {
            var pool = PoolPourQcm(round.Cible, track, catalogueComplet, tags);
            var options = qcmGenerator.GenererOptions(track, pool, config, Random.Shared, round.Cible);
            round.QcmOptionTrackIds = options.OptionsTrackIds.ToList();
        }
    }

    /// <summary>Mode réellement jouable une fois la cible connue — partagé avec
    /// BonusRoundService.CreerBonusRound. PremiereLettre bascule en TapeReponse quand la cible n'a pas
    /// de première lettre A-Z : Année (V2, section 12.5, pas de "première lettre" d'un nombre) et,
    /// audit 2026-11-10, un nom de film commençant par un chiffre ("8 Mile") — la cible Film est
    /// imposée avant le contrôle d'éligibilité de ChoisirCible, qui ne s'applique qu'à Titre/Auteur.</summary>
    internal static RoundMode ModeJouable(IAnswerMatcher answerMatcher, RoundMode mode, RoundCible cible, Track track)
    {
        if (mode != RoundMode.PremiereLettre) return mode;
        if (cible == RoundCible.Annee) return RoundMode.TapeReponse;
        if (cible == RoundCible.Film && !EstEligiblePremiereLettre(answerMatcher, RoundCible.Film, track)) return RoundMode.TapeReponse;
        return mode;
    }

    /// <summary>Pool de tirage des distracteurs QCM — retour utilisateur : une question Film (Disney)
    /// proposait "Cœur de pirate" en option, sans aucun rapport, parce que les distracteurs étaient
    /// tirés du catalogue complet plutôt que du thème réellement sélectionné pour la partie/série.
    /// Cible Film : restreint aux autres morceaux du même tag œuvre ("disney" ou "film-serie", voir
    /// TagsOeuvre — seuls à avoir un nom de film cohérent, et un Disney parmi des séries télé serait
    /// trop facile à éliminer) — jamais de repli catalogue complet ici, mieux vaut moins d'options
    /// que des incohérentes.
    /// Sinon : respecte le thème (tags), avec repli sur le catalogue complet seulement si le pool
    /// filtré est trop restreint pour fournir les 3 distracteurs + la bonne réponse — restreint ne
    /// veut pas seulement dire "moins de 4 morceaux" : un thème niche peut avoir 4+ morceaux mais
    /// moins de 3 AUTRES artistes distincts (retour utilisateur : "Angèle" deux fois dans un QCM
    /// "années 2020", catalogue avec exactement 2 titres d'Angèle tagués ainsi) — un pool insuffisant
    /// en diversité d'artistes forçait alors le filet de sécurité de QcmGenerator à dupliquer un
    /// libellé faute d'alternative, plutôt que d'élargir la recherche de distracteurs.</summary>
    /// <summary>Interne plutôt que privé : réutilisé par BonusRoundService.CreerBonusRound pour le
    /// même calcul de pool de distracteurs QCM (retour utilisateur : QCM aussi disponible en
    /// question bonus, pas seulement en round classique).</summary>
    internal static IReadOnlyList<Track> PoolPourQcm(RoundCible cible, Track correct, IReadOnlyList<Track> catalogueComplet, IReadOnlyList<string> tags)
    {
        if (cible == RoundCible.Film)
        {
            var tagOeuvre = TagsOeuvre.DuMorceau(correct) ?? TagsOeuvre.Disney;
            return catalogueComplet.Where(t => t.Tags.Contains(tagOeuvre, StringComparer.OrdinalIgnoreCase)).ToList();
        }

        // Thème aléatoire (tags vide) : FiltrerParTagsOuGenres renvoie tout le catalogue, morceaux à
        // tag œuvre exclusifs compris — audit 2026-11-10 : "Hakuna Matata" pouvait servir de
        // distracteur à un tube pop. Exclus ici comme dans le repli ci-dessous.
        var filtre = FiltrerParTagsOuGenres(catalogueComplet, tags)
            .Where(t => tags.Count > 0 || !TagsOeuvre.EstExclusif(t))
            .ToList();
        var artistesAutresDistincts = filtre
            .Select(AuteurVariantes.Premier)
            .Where(a => !string.Equals(a, AuteurVariantes.Premier(correct), StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Count();
        if (filtre.Count >= 4 && artistesAutresDistincts >= 3) return filtre;

        // Repli catalogue complet (thème trop niche pour fournir 4 options avec assez d'artistes
        // distincts) : les morceaux à tag œuvre exclusifs ("disney", "film-serie" seul) restent
        // exclus même ici (retour utilisateur : ils réapparaissaient comme distracteurs QCM dans une
        // série hors thème "disney", faute d'être filtrés dans ce repli).
        return catalogueComplet.Where(t => !TagsOeuvre.EstExclusif(t)).ToList();
    }

    public RoundAnswer? SoumettreReponse(GameSession session, Round round, SeriesConfig seriesConfig, Track track, string playerId, Guid roundId, string reponse, DateTimeOffset maintenant, Func<string, Track?>? resolveTrack = null)
    {
        if (session.EnPause) return null;
        if (round.DebutRound is null) return null;
        if (round.TermineA is not null) return null;
        if (round.Id != roundId) return null;
        if (round.Reponses.Any(r => r.PlayerId == playerId)) return null;
        // Audit 2026-11-10 : une réponse vide (bouton Valider sur champ vide) consommait l'unique
        // essai avec la pénalité d'une mauvaise réponse, plus sévère que l'absence.
        if (string.IsNullOrWhiteSpace(reponse)) return null;

        // QCM : le client renvoie l'identifiant opaque de l'option (RoundOption.OptionId), jamais un
        // TrackId (voir GameHub.ConstruireQcmOptions). Option inconnue = mauvaise réponse. Sans
        // Options (round construit hors du hub, tests unitaires), la réponse reste un TrackId.
        var estQcmMorceau = round.Mode == RoundMode.Qcm && round.Cible != RoundCible.Annee;
        var optionChoisie = estQcmMorceau ? round.Options?.FirstOrDefault(o => o.OptionId == reponse) : null;
        var trackIdSoumis = round.Options is null ? reponse : optionChoisie?.TrackId ?? "";

        var pointsEnJeu = scoring.CalculerPointsEnJeu(round.DebutRound.Value, maintenant, round.DureeEnPauseMs, seriesConfig);
        bool estCorrecte;
        int points;
        int? ecartAnnee = null;

        if (round.Cible == RoundCible.Annee)
        {
            // Qcm : comparaison stricte texte d'année (pas de TrackId, voir Round.AnneeOptions) —
            // pas de dégressivité par proximité, comme pour toute autre cible en mode Qcm. Saisie :
            // écart en années, dégressif jusqu'à ToleranceAnnee (voir ScoringService), non numérique
            // traité comme une mauvaise réponse habituelle (aucun écart calculable).
            if (round.Mode == RoundMode.Qcm)
            {
                estCorrecte = track.Year is not null && reponse == track.Year.Value.ToString();
                points = estCorrecte ? scoring.PointsBonneReponse(pointsEnJeu) : scoring.PointsMauvaiseReponse(pointsEnJeu, seriesConfig);
            }
            else if (track.Year is not null && int.TryParse(reponse, out var anneeReponse))
            {
                ecartAnnee = Math.Abs(anneeReponse - track.Year.Value);
                estCorrecte = ecartAnnee <= seriesConfig.ToleranceAnnee;
                points = scoring.PointsAnneeApproximative(pointsEnJeu, ecartAnnee.Value, seriesConfig);
            }
            else
            {
                estCorrecte = false;
                points = scoring.PointsMauvaiseReponse(pointsEnJeu, seriesConfig);
            }
        }
        else
        {
            var reponsesAcceptables = ReponsesAcceptables(round.Cible, track);
            estCorrecte = round.Mode switch
            {
                RoundMode.Qcm => trackIdSoumis.Length > 0 && EstQcmCorrect(round.Cible, track, trackIdSoumis, resolveTrack),
                RoundMode.PremiereLettre => reponsesAcceptables.Any(texte => EstPremiereLettreCorrecte(reponse, texte)),
                _ => reponsesAcceptables.Any(texte => answerMatcher.EstCorrecte(reponse, texte, session.Config)),
            };
            points = estCorrecte ? scoring.PointsBonneReponse(pointsEnJeu) : scoring.PointsMauvaiseReponse(pointsEnJeu, seriesConfig);
        }

        var tempsReponseMs = (int)Math.Max(0, (maintenant - round.DebutRound.Value).TotalMilliseconds - round.DureeEnPauseMs);

        var answer = new RoundAnswer
        {
            PlayerId = playerId,
            Timestamp = maintenant,
            // QCM : texte réellement affiché pour l'option choisie (lisible dans le récapitulatif du
            // host), plutôt que son identifiant opaque.
            Reponse = optionChoisie?.TexteAffiche ?? reponse,
            EstCorrecte = estCorrecte,
            Points = points,
            PointsEnJeu = pointsEnJeu,
            OptionChoisieTrackId = optionChoisie?.TrackId,
            OptionChoisieEstFeinte = optionChoisie?.EstFeinte ?? false,
            OptionChoisieEstPiege = optionChoisie?.EstPiege ?? false,
            TempsReponseMs = tempsReponseMs,
            EcartAnnee = ecartAnnee,
            AvecJoker = round.JokerIndicesParJoueur.ContainsKey(playerId),
        };

        round.Reponses.Add(answer);
        AppliquerPoints(session, playerId, points);

        return answer;
    }

    /// <summary>V2, section 12.7 — un joker par joueur et par partie complète. Toutes les conditions de
    /// refus sont vérifiées ici (même philosophie que le filet de sécurité de SoumettreReponse) : null
    /// signifie refus, jamais d'exception depuis Application (GameHub traduit en HubException).</summary>
    public JokerIndice? UtiliserJoker(GameSession session, Round round, Guid roundId, Track track, string playerId)
    {
        if (session.EnPause) return null;
        if (round.Id != roundId) return null;
        if (round.DebutRound is null || round.TermineA is not null) return null;
        if (round.Reponses.Any(r => r.PlayerId == playerId)) return null;

        var joueur = session.Players.FirstOrDefault(p => p.PlayerId == playerId);
        if (joueur is null || joueur.JokerUtilise) return null;

        var indice = jokerService.CalculerIndice(round.Mode, round.Cible, track, round.Options, round.AnneeOptions);
        joueur.JokerUtilise = true;
        round.JokerIndicesParJoueur[playerId] = indice;
        return indice;
    }

    public void TerminerParTimeout(GameSession session, Round round, SeriesConfig config)
    {
        // Idempotent : la clôture n'a lieu qu'une fois, même si le chrono et « Révéler maintenant »
        // se croisent.
        if (round.TermineA is not null) return;
        round.TermineA = DateTimeOffset.UtcNow;

        var repondants = round.Reponses.Select(r => r.PlayerId).ToHashSet();
        var penalite = scoring.PointsAbsenceReponse(config);

        // Un joueur parti (QuitterPartie) n'est plus compté absent — voir Player.APartie.
        foreach (var player in session.Players.Where(p => !p.APartie && !repondants.Contains(p.PlayerId)))
        {
            // Décision utilisateur (review fonctionnelle 2026-12-12) : un joueur déconnecté (délai de
            // grâce écoulé) n'est plus pénalisé — l'absence reste tracée (stats, titres), à 0 point. La
            // pénalité d'abstention ne vise que les joueurs présents qui choisissent de ne pas répondre.
            var points = player.EstConnecte ? penalite : 0;
            round.Reponses.Add(new RoundAnswer
            {
                PlayerId = player.PlayerId,
                Timestamp = DateTimeOffset.UtcNow,
                Reponse = "",
                EstCorrecte = false,
                Points = points,
                PointsEnJeu = 0,
                EstAbsent = true,
            });

            AppliquerPoints(session, player.PlayerId, points);
        }
    }

    public RoundAnswer? ValiderManuellement(GameSession session, Round round, SeriesConfig config, string playerId, bool estCorrecte)
    {
        var answer = round.Reponses.FirstOrDefault(r => r.PlayerId == playerId);
        // Audit 2026-11-10 : une absence (PointsEnJeu = 0) validée à la main remettait ses points à 0
        // (+5) sans changer EstAbsent — il n'y a pas de réponse à juger.
        if (answer is null || answer.EstAbsent) return null;

        // Cible Année saisie : "faux" ne doit jamais être plus clément que l'échelle de proximité
        // qui s'appliquait déjà (jusqu'à −100 % des points en jeu, voir PointsAnneeApproximative).
        var pointsFaux = answer.EcartAnnee is { } ecart
            ? Math.Min(scoring.PointsMauvaiseReponse(answer.PointsEnJeu, config), scoring.PointsAnneeApproximative(answer.PointsEnJeu, ecart, config))
            : scoring.PointsMauvaiseReponse(answer.PointsEnJeu, config);
        var nouveauxPoints = estCorrecte ? scoring.PointsBonneReponse(answer.PointsEnJeu) : pointsFaux;

        AppliquerPoints(session, playerId, nouveauxPoints - answer.Points);
        answer.EstCorrecte = estCorrecte;
        answer.Points = nouveauxPoints;

        return answer;
    }

    // Retour utilisateur : une série thématique "années 2010" recevait des chansons Disney, parce
    // que ~45 % du catalogue "disney" est aussi tagué par décennie (les remakes/films récents) —
    // le filtre matchait bien la décennie, mais le résultat ne "sonnait" pas comme le thème
    // attendu. Disney a un univers musical trop particulier (comédies musicales, voix de
    // doublage) pour se mélanger à un thème générique : exclu de tout thème AUTRE que "disney"
    // lui-même, quand bien même un morceau correspondrait par ailleurs (décennie, genre). Même
    // règle pour "film-serie", sauf morceau "double" sélectionné par un de ses autres tags (voir
    // TagsOeuvre.AdmisDansTheme).
    private static IEnumerable<Track> FiltrerParTagsOuGenres(IReadOnlyList<Track> pool, IReadOnlyList<string> tags)
    {
        if (tags.Count == 0) return pool;

        var candidats = pool.Where(t =>
            t.Tags.Intersect(tags, StringComparer.OrdinalIgnoreCase).Any() || t.Genres.Intersect(tags, StringComparer.OrdinalIgnoreCase).Any());

        return candidats.Where(t => TagsOeuvre.AdmisDansTheme(t, tags));
    }

    private static void AppliquerPoints(GameSession session, string playerId, int points)
    {
        var player = session.Players.FirstOrDefault(p => p.PlayerId == playerId);
        if (player is not null) player.Score += points;
    }

    private bool EstPremiereLettreCorrecte(string reponse, string texteAttendu)
    {
        var normaliseeReponse = answerMatcher.Normaliser(reponse);
        var normaliseAttendu = answerMatcher.Normaliser(texteAttendu);
        // Article de tête facultatif (« The Beatles » : T ou B) — review fonctionnelle 2026-12-12.
        return ArticlesInitiaux.PremiereLettreCorrespond(normaliseeReponse, normaliseAttendu);
    }

    /// <summary>Textes acceptés comme bonne réponse pour la cible du round — plusieurs valeurs
    /// possibles seulement pour Auteur (featurings, voir AuteurVariantes). Interne plutôt que privé :
    /// réutilisé par EstEligiblePremiereLettre ci-dessous.</summary>
    internal static IEnumerable<string> ReponsesAcceptables(RoundCible cible, Track track) => cible switch
    {
        RoundCible.Auteur => AuteurVariantes.Acceptables(track),
        RoundCible.Film => [FilmNameResolver.Resoudre(track)],
        _ => TitreVariantes.Acceptables(track.Title)
    };

    /// <summary>Cible du round/question bonus — partagée avec BonusRoundService.CreerBonusRound.
    /// Film forcé pour les morceaux à tag œuvre selon le thème de la série (TagsOeuvre.ForceCibleFilm ; ni le titre réel ni l'artiste crédité n'y sont
    /// devinables, voir DemarrerRound ci-dessus), sinon tirage pondéré (V2, GameConfig.PoidsCible*)
    /// parmi Titre/Auteur/Année, restreint aux cibles éligibles — longueur du titre
    /// (TitreVariantes.EstEligibleCommeCible), année connue (Track.Year) et, en Mode PremiereLettre,
    /// premier caractère effectivement une lettre pour Titre/Auteur (retour utilisateur : un auteur
    /// comme "50 Cent" ne matche aucune tuile A-Z côté joueur, voir EstEligiblePremiereLettre — la
    /// combinaison PremiereLettre+Année n'est pas filtrée ici, voir DemarrerRound qui bascule alors
    /// le Mode vers TapeReponse après coup). Jamais totalement bloquant : si aucune cible n'est
    /// éligible (rare), retombe sur Auteur quand même plutôt que d'empêcher le round, même
    /// philosophie que le filet de sécurité de QcmGenerator. `forcerAnnee` (quota par série, voir
    /// QuotaQuestionsAnnee) : true impose l'Année si l'année est connue, false l'exclut du tirage,
    /// null garde le tirage pondéré avec PoidsCibleAnnee.</summary>
    internal static RoundCible ChoisirCible(IAnswerMatcher answerMatcher, RoundMode mode, Track track, GameConfig config, IReadOnlyList<string> tagsSerie, bool? forcerAnnee = null)
    {
        if (TagsOeuvre.ForceCibleFilm(track, tagsSerie)) return RoundCible.Film;
        if (forcerAnnee == true && track.Year is not null) return RoundCible.Annee;

        var titreEligible = TitreVariantes.EstEligibleCommeCible(track.Title)
            && (mode != RoundMode.PremiereLettre || EstEligiblePremiereLettre(answerMatcher, RoundCible.Titre, track));
        var auteurEligible = mode != RoundMode.PremiereLettre || EstEligiblePremiereLettre(answerMatcher, RoundCible.Auteur, track);
        var anneeEligible = track.Year is not null && forcerAnnee is null;

        var candidats = new List<(RoundCible Cible, int Poids)>();
        if (titreEligible) candidats.Add((RoundCible.Titre, config.PoidsCibleTitre));
        if (auteurEligible) candidats.Add((RoundCible.Auteur, config.PoidsCibleAuteur));
        if (anneeEligible) candidats.Add((RoundCible.Annee, config.PoidsCibleAnnee));

        if (candidats.Count == 0) return RoundCible.Auteur;

        var totalPoids = candidats.Sum(c => c.Poids);
        if (totalPoids <= 0) return candidats[Random.Shared.Next(candidats.Count)].Cible;

        var tirage = Random.Shared.Next(totalPoids);
        var cumul = 0;
        foreach (var (cible, poids) in candidats)
        {
            cumul += poids;
            if (tirage < cumul) return cible;
        }

        return candidats[^1].Cible;
    }

    /// <summary>Un texte candidat n'est éligible comme cible "Première lettre" que si son premier
    /// caractère, une fois normalisé (AnswerMatcher.Normaliser : minuscule, sans accents), est une
    /// lettre — jamais un chiffre (ex. "50 Cent"), qui ne matcherait aucune des tuiles A-Z proposées
    /// côté joueur (voir _LetterAnswer, app/lib/screens/answer_phase_screen.dart). Les symboles de
    /// tête sont déjà neutralisés par la normalisation elle-même (ex. "$uicideboy$" -> "uicideboy",
    /// le premier caractère normalisé reste une lettre) — seuls les chiffres de tête posent
    /// réellement problème.</summary>
    internal static bool EstEligiblePremiereLettre(IAnswerMatcher answerMatcher, RoundCible cible, Track track) =>
        ReponsesAcceptables(cible, track).Any(texte =>
        {
            var normalise = answerMatcher.Normaliser(texte);
            return normalise.Length > 0 && char.IsLetter(normalise[0]);
        });

    /// <summary>Une réponse Qcm est correcte si le TrackId cliqué correspond, OU — repli — si le
    /// libellé RÉELLEMENT affiché pour ce TrackId est identique à celui de la bonne réponse. Interne
    /// plutôt que privé : réutilisé par BonusRoundService.SoumettreReponse (voir PoolPourQcm pour le
    /// même principe de partage).</summary>
    internal static bool EstQcmCorrect(RoundCible cible, Track correct, string reponseTrackId, Func<string, Track?>? resolveTrack)
    {
        if (reponseTrackId == correct.Id) return true;
        var soumis = resolveTrack?.Invoke(reponseTrackId);
        return soumis is not null && EstQcmEquivalent(cible, correct, soumis);
    }

    /// <summary>Deux morceaux différents peuvent afficher EXACTEMENT le même texte en Qcm — le filet
    /// de sécurité de QcmGenerator (catalogue trop restreint pour un thème) peut laisser passer un
    /// distracteur du même auteur/titre que la bonne réponse (retour utilisateur : "Myles Smith" en
    /// double, TrackId différent mais texte affiché identique, réponse comptée fausse à tort). Compare
    /// donc le même libellé que celui réellement affiché au joueur (Qcm : premier auteur seulement,
    /// voir app/lib/screens/answer_phase_screen.dart:_QcmAnswers.label / host/display.js:
    /// libelleOptionQcm) — jamais via AuteurVariantes/TitreVariantes (tolérance de saisie texte, pas
    /// équivalence d'affichage), et jamais via les DTOs QcmOptionDto (les feintes de GameHub n'y
    /// changent que le texte envoyé aux clients, jamais ces champs bruts ni le TrackId soumis).</summary>
    internal static bool EstQcmEquivalent(RoundCible cible, Track a, Track b) => cible switch
    {
        RoundCible.Auteur => string.Equals(AuteurVariantes.Premier(a), AuteurVariantes.Premier(b), StringComparison.OrdinalIgnoreCase),
        RoundCible.Film => string.Equals(FilmNameResolver.Resoudre(a), FilmNameResolver.Resoudre(b), StringComparison.OrdinalIgnoreCase),
        _ => string.Equals(a.Title, b.Title, StringComparison.OrdinalIgnoreCase),
    };
}
