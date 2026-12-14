"use strict";

import { escapeHtml } from "./format.js";
import { couleurAvatar, couleurClassement } from "./palette.js";

// Refonte UI (lot 2) : pastille de rang 1/2/3 aux couleurs du podium (COULEURS_PODIUM) à la place
// des emojis de médailles — même rendu que côté Flutter (player_avatar.dart).
const FOND_RANG = ["var(--mustard)", "var(--ink-dim)", "var(--coral)"];

// roster : { joueurs, equipes } — voir palette.js:couleurAvatar. rang (0-indexé) : si fourni et < 3,
// affiche une pastille de rang à la place des initiales (classement final / tableau général
// uniquement — pas pendant un round en cours).
export function avatarHtml(id, nom, rang, roster) {
  if (rang !== undefined && rang < 3) {
    return `<span class="avatar avatar--rang" style="background: ${FOND_RANG[rang]};">${rang + 1}</span>`;
  }
  const initiale = escapeHtml((nom || "?").trim().slice(0, 1).toUpperCase() || "?");
  return `<span class="avatar" style="background: ${couleurAvatar(id, roster)};">${initiale}</span>`;
}

// Scores complets — uniquement pour le tableau général et la fin de partie, moments de reveal
// volontaire (voir docs/architecture.md section 7). medailles : false pour un score en cours
// (panneau de contrôle uniquement, jamais diffusé à l'écran public), true pour un classement figé.
export function renderScoreList(container, dto, roster, { medailles = false } = {}) {
  container.innerHTML = "";

  const ligne = (groupe, id, nom, score, rang) => {
    const li = document.createElement("li");
    // Repères de l'animation du tableau général (display-animations.js:jouerTableauGeneral).
    li.dataset.groupe = groupe;
    li.dataset.id = id;
    li.dataset.score = score;
    li.innerHTML = `
      <div class="player-row">${avatarHtml(id, nom, medailles ? rang : undefined, roster)}<span>${escapeHtml(nom)}</span></div>
      <span>${score}</span>
    `;
    return li;
  };
  const titre = (texte) => {
    const li = document.createElement("li");
    li.innerHTML = `<strong>${texte}</strong><span></span>`;
    return li;
  };

  const joueurs = [...dto.joueurs].sort((a, b) => b.score - a.score);
  const equipes = dto.equipes && dto.equipes.length > 0 ? [...dto.equipes].sort((a, b) => b.score - a.score) : null;

  // Review fonctionnelle 2026-12-12 : en mode équipes, ce sont les équipes qui gagnent — elles passent
  // en premier, les joueurs ensuite à titre de détail.
  if (equipes) {
    container.appendChild(titre("Équipes"));
    equipes.forEach((eq) => container.appendChild(ligne("equipes", eq.teamId, eq.nom, eq.score, rangAvecEgalites(equipes, eq.score))));
    container.appendChild(titre("Joueurs"));
  }
  joueurs.forEach((j) => container.appendChild(ligne("joueurs", j.playerId, j.nom, j.score, rangAvecEgalites(joueurs, j.score))));
}

// Rang 0-indexé avec ex æquo (review fonctionnelle 2026-12-12) : nombre de scores strictement
// supérieurs — deux joueurs à égalité partagent la même place (architecture.md, « Égalités en fin de
// partie »), au lieu de recevoir l'or et l'argent selon l'ordre de tri.
export function rangAvecEgalites(liste, score) {
  return liste.filter((e) => e.score > score).length;
}

// Graphique "qui menait quand" — un point par série résolue (voir state.js:scoreHistory), plus un
// point de départ (tout le monde à 0) et le score final. Dessiné en SVG à la main (pas de
// bibliothèque externe, cohérent avec le reste de host/) — une ligne par joueur/équipe, couleur
// alignée sur les avatars utilisés partout ailleurs. Partagé entre le panneau de contrôle et l'écran
// public (reçu via syncDisplay côté display.js plutôt que redessiné indépendamment) pour garantir un
// rendu identique.
export function renderScoreChart(container, history, finalDto, roster) {
  container.innerHTML = "";
  if (!history || history.length === 0) return; // partie terminée avant le moindre round résolu

  const useEquipes = finalDto.equipes && finalDto.equipes.length > 0;
  const depart = {
    label: "Départ",
    joueurs: (roster?.joueurs ?? []).map((p) => ({ playerId: p.playerId, score: 0 })),
    equipes: (roster?.equipes ?? []).map((e) => ({ teamId: e.id ?? e.teamId, score: 0 })),
  };
  const points = [depart, ...history, { label: "Final", joueurs: finalDto.joueurs, equipes: finalDto.equipes }];
  const series = useEquipes
    ? finalDto.equipes.map((e) => ({ id: e.teamId, nom: e.nom }))
    : finalDto.joueurs.map((j) => ({ id: j.playerId, nom: j.nom }));

  // Rang final (0-indexé) par id — même tri que renderScoreList({ medailles: true }) — pour
  // aligner les couleurs du graphique sur celles du podium plutôt que l'ordre d'arrivée.
  const classementFinal = [...(useEquipes ? finalDto.equipes : finalDto.joueurs)]
    .sort((a, b) => b.score - a.score)
    .map((x) => (useEquipes ? x.teamId : x.playerId));

  const width = 900;
  const height = 320;
  const padding = { top: 20, right: 24, bottom: 36, left: 44 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  const valeurs = points.flatMap((p) => (useEquipes ? p.equipes : p.joueurs).map((x) => x.score));
  const minScore = Math.min(0, ...valeurs);
  const maxScore = Math.max(0, ...valeurs);
  const range = maxScore - minScore || 1;

  const posX = (i) => padding.left + (points.length === 1 ? 0 : (i / (points.length - 1)) * plotW);
  const posY = (v) => padding.top + plotH - ((v - minScore) / range) * plotH;

  let svg = `<svg viewBox="0 0 ${width} ${height}" class="score-chart-svg" preserveAspectRatio="xMidYMid meet">`;

  if (minScore < 0) {
    svg += `<line x1="${padding.left}" y1="${posY(0)}" x2="${width - padding.right}" y2="${posY(0)}" class="score-chart-zero" />`;
  }

  points.forEach((p, i) => {
    svg += `<text x="${posX(i)}" y="${height - 12}" class="score-chart-axis-label" text-anchor="middle">${escapeHtml(p.label)}</text>`;
  });

  for (const s of series) {
    const couleur = couleurClassement(s.id, classementFinal.indexOf(s.id), roster);
    const coords = points.map((p, i) => {
      const pool = useEquipes ? p.equipes : p.joueurs;
      const entree = pool.find((x) => (useEquipes ? x.teamId : x.playerId) === s.id);
      return [posX(i), posY(entree ? entree.score : 0)];
    });
    svg += `<polyline points="${coords.map(([x, y]) => `${x},${y}`).join(" ")}" class="score-chart-line" style="stroke: ${couleur}" />`;
    for (const [cx, cy] of coords) {
      svg += `<circle cx="${cx}" cy="${cy}" r="4.5" class="score-chart-dot" style="fill: ${couleur}" />`;
    }
  }

  svg += `</svg>`;

  const legende = series
    .map(
      (s) => `
    <span class="score-chart-legend-item">
      <span class="score-chart-legend-swatch" style="background: ${couleurClassement(s.id, classementFinal.indexOf(s.id), roster)}"></span>
      ${escapeHtml(s.nom)}
    </span>`
    )
    .join("");

  container.innerHTML = `${svg}<div class="score-chart-legend">${legende}</div>`;
}

// Défilement séquentiel des titres de fin de partie (V2, section 12.6) — même DTO host/joueurs, pas
// de secret ici. `els` regroupe les noeuds cibles ({ panel, compteur, libelle, description, joueurs })
// pour être réutilisable tel quel entre le panneau de contrôle (index.html) et l'écran public
// (display.html). `index === -1` masque le panneau (défilement pas démarré ou terminé).
export function renderTitrePanel(els, titres, index, roster) {
  if (index < 0 || index >= titres.length) {
    els.panel.classList.add("hidden");
    return;
  }

  const titre = titres[index];
  const noms = titre.playerIds.map((id) => (roster?.joueurs ?? []).find((j) => j.playerId === id)?.nom ?? id);

  els.panel.classList.remove("hidden");
  els.compteur.textContent = `Titre ${index + 1} / ${titres.length}`;
  els.libelle.textContent = titre.libelle;
  els.description.textContent = titre.description;
  els.joueurs.textContent = noms.join(", ");
}

// Mémoïsation par conteneur (data-qr-key) plutôt que par module — retour utilisateur (2026-10-17) :
// l'écran public affiche désormais deux QR (salle d'attente + badge « Rejoindre » en pleine partie).
export function renderJoinQrCode(container, serverUrl, code) {
  if (!container || !code || !serverUrl) return;

  const key = serverUrl + "|" + code;
  if (container.dataset.qrKey === key) return;
  container.dataset.qrKey = key;

  dessinerQr(container, JSON.stringify({ server: serverUrl, code }));
}

function dessinerQr(container, contenu) {
  const qr = qrcode(0, "M");
  qr.addData(contenu);
  qr.make();
  container.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}

// QR « iPhone » (2026-12-14) : un simple lien vers la version web servie par le Pi, à scanner avec
// l'appareil photo, code déjà rempli (app/lib/services/version_web.dart:codeDepuisLien). Retourne false
// si la page host est ouverte en « localhost » : ce lien ne mènerait nulle part depuis un téléphone.
export function renderPlayQrCode(container, serverUrl, code) {
  if (!container || !code || !serverUrl) return false;
  const base = new URL(serverUrl);
  if (["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) return false;
  const lien = `${base.origin}/play/?code=${encodeURIComponent(code)}`;
  if (container.dataset.qrKey !== lien) {
    container.dataset.qrKey = lien;
    dessinerQr(container, lien);
  }
  return true;
}

// Refonte UI (lot 1) — couleur + forme par position d'option QCM, identiques sur les téléphones
// (app/lib/widgets/qcm_tile.dart:styleOptionQcm, même ordre) : corail ▲, cobalt ◆, moutarde ●,
// vert ■. La forme garde l'information lisible sans distinguer les couleurs.
const FORMES_QCM = [
  '<path d="M12 2.4 22.8 21.6H1.2Z"/>',
  '<path d="M12 0 24 12 12 24 0 12Z"/>',
  '<circle cx="12" cy="12" r="10.6"/>',
  '<rect x="2.4" y="2.4" width="19.2" height="19.2" rx="1.5"/>',
];

export function formeQcmSvg(index) {
  return `<svg class="qcm-forme" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${FORMES_QCM[index % 4]}</svg>`;
}
