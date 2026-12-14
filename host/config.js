"use strict";

// Formulaires de création/configuration de partie (écrans "connect"/"setup" + bloc
// #blindtest-config du lobby) — restent pilotés par des event listeners DOM directs, hors du flux
// état→rendu (docs/refactor-decisions.md section 2 : ni données serveur à refléter en continu, ni
// input à protéger d'un re-render pendant la saisie).
//
// Depuis docs/refactor-decisions.md section 1, la répartition des thèmes par série, les paliers de
// mise bonus et le tirage des modes de round sont calculés côté serveur (Blindify.Application.
// Rounds.SeriesPlanner) — ce module se contente de collecter les choix de l'écran et d'envoyer une
// intention (nombre de séries/rounds/durée + vivier de thèmes), plus léger qu'avant.

import { state, notify, saveHostSession } from "./state.js";
import { invoke } from "./transport.js";
import { escapeHtml } from "./shared/format.js";

const el = (id) => document.getElementById(id);

export async function chargerTagsDisponibles() {
  try {
    const response = await fetch(`${state.serverBaseUrl}/api/tags`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.tagsDisponibles = await response.json();
  } catch (err) {
    console.error("Impossible de charger les thèmes disponibles :", err);
    state.tagsDisponibles = [];
  }
  renderTagPicker();
}

function renderTagPicker() {
  const container = el("setup-tags-container");
  // La case "aléatoire" est statique dans le HTML — on ne retire que les tuiles générées.
  container.querySelectorAll(".tag-tile:not(.tag-tile--random)").forEach((tile) => tile.remove());

  for (const tag of state.tagsDisponibles) {
    const label = document.createElement("label");
    label.className = "tag-tile";
    label.innerHTML = `<input type="checkbox" value="${escapeHtml(tag)}" /> ${escapeHtml(tag)}`;
    container.appendChild(label);
  }
}

// Cocher "aléatoire" grise et décoche tous les autres thèmes (le payload envoie alors
// themesVivier: [], qui pioche dans tout le catalogue côté backend).
el("setup-tags-aleatoire").addEventListener("change", (e) => {
  const aleatoire = e.target.checked;
  el("setup-tags-container")
    .querySelectorAll(".tag-tile:not(.tag-tile--random) input")
    .forEach((input) => {
      input.disabled = aleatoire;
      if (aleatoire) input.checked = false;
    });
});

// Case "aléatoire" cochée -> tags: [] (tout le catalogue). Sinon, un thème coché ou plus (le vivier
// candidat — voir SeriesPlanner.AssignerThemesAuxSeries côté serveur pour la répartition par série).
function themesSelectionnes() {
  if (el("setup-tags-aleatoire").checked) return [];
  return Array.from(el("setup-tags-container").querySelectorAll(".tag-tile:not(.tag-tile--random) input:checked")).map(
    (input) => input.value
  );
}

// Volontairement minimal (retour utilisateur du 2026-08-24) : crée seulement le lobby, la
// configuration du blindtest est soumise séparément par buildConfigurerPartieRequest.
function buildCreateGameRequest() {
  const modeEquipe = el("setup-mode-equipe").checked;
  const nomsEquipes = modeEquipe
    ? el("setup-noms-equipes")
        .value.split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return { modeEquipe, nomsEquipes };
}

// Intention envoyée au serveur (voir en-tête de fichier) — les valeurs par défaut non exposées dans
// cet écran (points, pénalités, durées des phases bonus) restent celles de
// ConfigurerPartieRequestDto côté backend, jamais recalculées ici.
function buildConfigurerPartieRequest() {
  const utiliserVotes = el("setup-vote-joueurs").checked;
  return {
    nombreSeries: Math.max(1, parseInt(el("setup-nombre-series").value, 10) || 1),
    nombreRoundsClassiques: parseInt(el("setup-nombre-rounds").value, 10),
    dureeFenetreReponseMs: parseInt(el("setup-duree-fenetre").value, 10) * 1000,
    themesVivier: utiliserVotes ? [] : themesSelectionnes(),
    config: null,
    afficherEcart: el("setup-afficher-ecart").checked,
    utiliserVotes,
  };
}

// ----- Vote des thèmes par les joueurs (retour utilisateur 2026-10-17) -----
// Le décompte (state.votesThemes) est rendu par render.js:renderVotePanel — donnée serveur, dans le
// flux état→rendu ; ici seulement les commandes du formulaire.

el("setup-vote-joueurs").addEventListener("change", (e) => {
  el("vote-panel").classList.toggle("hidden", !e.target.checked);
  el("themes-host").classList.toggle("hidden", e.target.checked);
  notify();
});

el("btn-ouvrir-vote").addEventListener("click", async () => {
  el("vote-error").textContent = "";
  try {
    // Seuls les thèmes assez fournis pour le nombre de rounds choisi sont proposés aux joueurs.
    await invoke.ouvrirVoteThemes({
      votesParJoueur: lireEntier("setup-votes-par-joueur", 2),
      nombreRoundsMin: lireEntier("setup-nombre-rounds", 1),
    });
  } catch (err) {
    console.error(err);
    el("vote-error").textContent = "Erreur : " + (err.message || err);
  }
});

el("setup-mode-equipe").addEventListener("change", (e) => {
  el("setup-equipes-wrapper").classList.toggle("hidden", !e.target.checked);
});

el("btn-create-game").addEventListener("click", async () => {
  const errorEl = el("setup-error");
  errorEl.textContent = "";

  try {
    const payload = buildCreateGameRequest();
    const result = await invoke.createGame(payload);
    state.gameCode = result.code;
    state.hostSecret = result.hostSecret;
    saveHostSession();
    state.partieConfiguree = false;
    el("configurer-error").textContent = "";
    el("configurer-note").textContent = "";
    state.roundsDemarres = 0;
    state.scoreHistory = [];
    state.dernierScoreDto = null;
    state.historiqueLabelEnAttente = null;
    state.players = [];
    state.votesThemes = null;
    state.misesEnregistrees = [];
    state.equipes = result.teams ?? [];
    state.equipeParJoueur = {};
    state.currentScreen = "lobby";
    state.currentDisplayScreen = "lobby";
    state.currentRoundInfo = {};
    state.currentRevealInfo = {};
    state.currentScoresInfo = null;
    state.currentTitresInfo = [];
    state.titreIndexAffiche = -1;
    state.morceauxJoues = [];
    notify();
    chargerPresets();
  } catch (err) {
    console.error(err);
    errorEl.textContent = "Erreur : " + (err.message || err);
  }
});

// Rappelable autant de fois que nécessaire tant que la partie n'a pas démarré (voir
// GameHub.ConfigurerPartie) — un essai raté (ex. thème trop niche pour le nombre de rounds
// demandé) laisse la configuration précédente intacte côté serveur, donc "Démarrer la partie"
// reste utilisable si une configuration avait déjà réussi auparavant pour ce lobby.
el("btn-configurer-partie").addEventListener("click", async () => {
  const errorEl = el("configurer-error");
  errorEl.textContent = "";
  el("configurer-note").textContent = "";

  const payload = buildConfigurerPartieRequest();

  if (payload.utiliserVotes) {
    // Contrôle déjà fait côté serveur (ConfigurerPartie) — ici pour un message immédiat et explicite.
    const themesVotes = state.votesThemes?.themesDistincts ?? 0;
    if (themesVotes === 0) {
      errorEl.textContent = "Aucun thème voté pour l'instant — ouvre le vote et attends les joueurs.";
      return;
    }
    if (payload.nombreSeries > themesVotes) {
      errorEl.textContent = `Seulement ${themesVotes} thème${themesVotes > 1 ? "s" : ""} voté${themesVotes > 1 ? "s" : ""} : ${themesVotes} série${themesVotes > 1 ? "s" : ""} au maximum.`;
      return;
    }
  } else if (!el("setup-tags-aleatoire").checked && themesSelectionnes().length === 0) {
    errorEl.textContent = "Coche au moins un thème, ou « Thème aléatoire ».";
    return;
  }

  try {
    await invoke.configurerPartie(payload);
    state.nombreRoundsParSerie = payload.nombreRoundsClassiques;
    state.nombreSeriesTotal = payload.nombreSeries;
    state.themesVivier = payload.themesVivier;
    // Les thèmes réellement assignés à chaque série ne sont plus connus ici (calculés côté serveur,
    // voir SeriesPlanner) — appris série par série via l'événement SerieAnnoncee, voir handlers.js.
    state.tagsParSerieCourante = [];
    state.serieCouranteIndex = 0;
    state.partieConfiguree = true;
    notify();
    el("configurer-note").textContent = "Configuration validée — prêt à démarrer.";
  } catch (err) {
    console.error(err);
    errorEl.textContent = "Erreur : " + (err.message || err);
  }
});


// ----- Préréglages et durée estimée (refonte UI, lot 2) -----

// Durées des phases bonus : valeurs par défaut de ConfigurerPartieRequestDto côté backend (15 s de
// mise, 20 s de question), jamais envoyées par ce panneau. Annonce de série : DUREE_INTRO_SERIE_MS
// (main.js). Approximation : ne compte ni les pauses ni les « Révéler maintenant ».
const DUREE_MISE_S = 15;
const DUREE_QUESTION_BONUS_S = 20;
const DUREE_INTRO_SERIE_S = 5;

function lireEntier(id, defaut) {
  return Math.max(1, parseInt(el(id).value, 10) || defaut);
}

export function dureeEstimeeMinutes() {
  const series = lireEntier("setup-nombre-series", 1);
  const rounds = lireEntier("setup-nombre-rounds", 1);
  const fenetre = lireEntier("setup-duree-fenetre", 15);
  const delai = lireEntier("setup-delai-enchainement", 10);
  const parSerie = DUREE_INTRO_SERIE_S + rounds * (fenetre + delai) + DUREE_MISE_S + DUREE_QUESTION_BONUS_S + delai;
  return Math.max(1, Math.round((series * parSerie) / 60));
}

function majResumeConfiguration() {
  const series = lireEntier("setup-nombre-series", 1);
  const rounds = lireEntier("setup-nombre-rounds", 1);
  const fenetre = lireEntier("setup-duree-fenetre", 15);
  el("config-resume").textContent =
    `${series} série${series > 1 ? "s" : ""} × ${rounds} rounds · ${fenetre} s par réponse · ≈ ${dureeEstimeeMinutes()} min`;

  for (const bouton of el("presets").querySelectorAll(".preset")) {
    const actif =
      Number(bouton.dataset.series) === series &&
      Number(bouton.dataset.rounds) === rounds &&
      Number(bouton.dataset.duree) === fenetre;
    bouton.classList.toggle("preset--actif", actif);
    bouton.setAttribute("aria-pressed", String(actif));
  }
}

el("presets").addEventListener("click", async (event) => {
  const bouton = event.target.closest(".preset");
  if (!bouton) return;

  // Configuration enregistrée (lot 3) : « × » la supprime, un clic ailleurs l'applique en entier.
  if (bouton.classList.contains("preset--enregistre")) {
    const preset = presetsEnregistres.find((p) => p.nom === bouton.dataset.nom);
    if (!preset) return;
    if (event.target.closest(".preset-supprimer")) await supprimerPreset(preset.nom);
    else appliquerPresetEnregistre(preset);
    return;
  }

  el("setup-nombre-series").value = bouton.dataset.series;
  el("setup-nombre-rounds").value = bouton.dataset.rounds;
  el("setup-duree-fenetre").value = bouton.dataset.duree;
  majResumeConfiguration();
});

for (const id of ["setup-nombre-series", "setup-nombre-rounds", "setup-duree-fenetre", "setup-delai-enchainement"]) {
  el(id).addEventListener("input", majResumeConfiguration);
}
majResumeConfiguration();

// ----- Configurations enregistrées (refonte UI, lot 3) -----
// Stockées sur le Pi (data/presets.json, voir GameHub.ListerPresets/EnregistrerPreset/
// SupprimerPreset) : disponibles quel que soit le PC utilisé comme host. Un clic restaure tout le
// formulaire, y compris les réglages propres à cette page (musique continue, délai d'enchaînement).

let presetsEnregistres = [];

export async function chargerPresets() {
  try {
    presetsEnregistres = await invoke.listerPresets();
  } catch (err) {
    console.error("Impossible de charger les configurations enregistrées :", err);
    presetsEnregistres = [];
  }
  renderPresetsEnregistres();
}

function renderPresetsEnregistres() {
  const conteneur = el("presets");
  conteneur.querySelectorAll(".preset--enregistre").forEach((b) => b.remove());
  for (const p of presetsEnregistres) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "preset preset--enregistre";
    bouton.dataset.nom = p.nom;
    // data-series/rounds/duree : même surbrillance « format actif » que les préréglages fixes.
    bouton.dataset.series = String(p.nombreSeries);
    bouton.dataset.rounds = String(p.nombreRoundsClassiques);
    bouton.dataset.duree = String(Math.round(p.dureeFenetreReponseMs / 1000));
    bouton.innerHTML =
      `<span class="preset-nom">★ ${escapeHtml(p.nom)}</span>` +
      `<small>${p.nombreSeries} × ${p.nombreRoundsClassiques} · ${Math.round(p.dureeFenetreReponseMs / 1000)} s</small>` +
      `<span class="preset-supprimer" title="Supprimer cette configuration" aria-label="Supprimer ${escapeHtml(p.nom)}">×</span>`;
    conteneur.appendChild(bouton);
  }
  majResumeConfiguration();
}

function appliquerPresetEnregistre(p) {
  el("setup-nombre-series").value = p.nombreSeries;
  el("setup-nombre-rounds").value = p.nombreRoundsClassiques;
  el("setup-duree-fenetre").value = Math.round(p.dureeFenetreReponseMs / 1000);
  el("setup-delai-enchainement").value = Math.round(p.delaiEnchainementMs / 1000);
  el("setup-audio-continu").checked = p.musiqueContinue;
  el("setup-afficher-ecart").checked = p.afficherEcart;

  const themes = new Set(p.themesVivier ?? []);
  const aleatoire = el("setup-tags-aleatoire");
  aleatoire.checked = themes.size === 0;
  el("setup-tags-container")
    .querySelectorAll(".tag-tile:not(.tag-tile--random) input")
    .forEach((input) => {
      input.disabled = aleatoire.checked;
      input.checked = themes.has(input.value);
    });

  el("presets-note").textContent = `« ${p.nom} » appliquée — pense à valider la configuration.`;
  majResumeConfiguration();
}

async function supprimerPreset(nom) {
  if (!window.confirm(`Supprimer la configuration « ${nom} » ?`)) return;
  try {
    presetsEnregistres = await invoke.supprimerPreset(nom);
    el("presets-note").textContent = `« ${nom} » supprimée.`;
    renderPresetsEnregistres();
  } catch (err) {
    console.error(err);
    el("presets-note").textContent = "Erreur : " + (err.message || err);
  }
}

el("btn-enregistrer-preset").addEventListener("click", async () => {
  const nom = window.prompt("Nom de la configuration (ex. Soirée famille) :")?.trim();
  if (!nom) return;
  try {
    presetsEnregistres = await invoke.enregistrerPreset({
      nom,
      nombreSeries: lireEntier("setup-nombre-series", 1),
      nombreRoundsClassiques: lireEntier("setup-nombre-rounds", 1),
      dureeFenetreReponseMs: lireEntier("setup-duree-fenetre", 15) * 1000,
      themesVivier: themesSelectionnes(),
      musiqueContinue: el("setup-audio-continu").checked,
      delaiEnchainementMs: lireEntier("setup-delai-enchainement", 10) * 1000,
      afficherEcart: el("setup-afficher-ecart").checked,
    });
    el("presets-note").textContent = `« ${nom} » enregistrée.`;
    renderPresetsEnregistres();
  } catch (err) {
    console.error(err);
    el("presets-note").textContent = "Erreur : " + (err.message || err);
  }
});
