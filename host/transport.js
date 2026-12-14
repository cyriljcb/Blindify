"use strict";

// Connexion SignalR + invocations sortantes — ne touche jamais au DOM (docs/refactor-decisions.md
// section 2). handlers.js reçoit la connexion créée ici pour y enregistrer ses `connection.on(...)`,
// mais c'est ce module qui possède le cycle de vie de la connexion elle-même.

let connection = null;

export function getConnection() {
  return connection;
}

// Crée la connexion sans la démarrer — laisse l'appelant enregistrer ses handlers `connection.on(...)`
// avant `demarrerConnexion`, pour ne manquer aucun événement émis juste après le handshake.
// Audit 2026-11-10 : les délais par défaut (0/2/10/30 s puis abandon) laissaient le host déconnecté
// pour de bon après ~40 s de coupure, sans écran de reconnexion. On réessaie indéfiniment, toutes
// les 5 s au-delà des premiers essais rapprochés.
const DELAIS_RECONNEXION_MS = [0, 1000, 2000, 5000];
const politiqueReconnexion = {
  nextRetryDelayInMilliseconds: ({ previousRetryCount }) =>
    DELAIS_RECONNEXION_MS[Math.min(previousRetryCount, DELAIS_RECONNEXION_MS.length - 1)],
};

// Arrête la connexion précédente avant d'en créer une autre (audit 2026-11-10 : une tentative
// expirée qui aboutissait plus tard laissait une connexion orpheline qui recevait encore les
// événements).
export async function arreterConnexion() {
  const precedente = connection;
  connection = null;
  if (precedente) {
    try {
      await precedente.stop();
    } catch {
      // Sans importance : la connexion est abandonnée.
    }
  }
}

export function creerConnexion(serverBaseUrl) {
  connection = new signalR.HubConnectionBuilder()
    .withUrl(`${serverBaseUrl}/hubs/game`, { withCredentials: false })
    .withAutomaticReconnect(politiqueReconnexion)
    // Détection rapide d'une connexion morte — mêmes valeurs que l'app, voir AddSignalR dans
    // Program.cs (le serveur coupe après 20 s sans ping).
    .withKeepAliveInterval(5000)
    .withServerTimeout(15000)
    .build();
  return connection;
}

// [timeoutMs] borne la tentative (utilisé pour la reconnexion auto au démarrage) ; sans borne pour
// un clic manuel sur "Se connecter".
export async function demarrerConnexion(timeoutMs = null) {
  const demarrage = connection.start();
  if (!timeoutMs) return demarrage;

  return Promise.race([
    demarrage,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Délai de connexion dépassé")), timeoutMs)),
  ]);
}

// ----- Invocations sortantes -----

export const invoke = {
  createGame: (payload) => connection.invoke("CreateGame", payload),
  rejoinAsHost: (code, hostSecret) => connection.invoke("RejoinAsHost", code, hostSecret),
  configurerPartie: (payload) => connection.invoke("ConfigurerPartie", payload),
  annoncerSerieCourante: () => connection.invoke("AnnoncerSerieCourante"),
  startRound: () => connection.invoke("StartRound"),
  startBonusRound: () => connection.invoke("StartBonusRound"),
  nextRound: () => connection.invoke("NextRound"),
  showLeaderboard: () => connection.invoke("ShowLeaderboard"),
  validateAnswerManually: (playerId, estCorrecte, roundId) => connection.invoke("ValidateAnswerManually", { playerId, estCorrecte, roundId }),
  pauseGame: () => connection.invoke("PauseGame"),
  resumeGame: () => connection.invoke("ResumeGame"),
  endGame: () => connection.invoke("EndGame"),
  rejouerPartie: () => connection.invoke("RejouerPartie"),
  revelerMaintenant: () => connection.invoke("RevelerMaintenant"),
  listerPresets: () => connection.invoke("ListerPresets"),
  enregistrerPreset: (preset) => connection.invoke("EnregistrerPreset", preset),
  supprimerPreset: (nom) => connection.invoke("SupprimerPreset", nom),
  publierEtatRegie: (etat) => connection.invoke("PublierEtatRegie", etat),
  fermerSalon: () => connection.invoke("FermerSalon"),
  ouvrirVoteThemes: (payload) => connection.invoke("OuvrirVoteThemes", payload),
  // V2, section 12.4 — commentaire: null si vide, jamais une chaîne vide (SignalementRequestDto.Commentaire
  // reste optionnel côté contrat).
  signalerMorceau: (trackId, raison, commentaire) =>
    connection.invoke("SignalerMorceau", { trackId, raison, commentaire: commentaire || null }),
};
