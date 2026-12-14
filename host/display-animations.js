"use strict";

// Mises en scène de l'écran public (2026-12-14) : tirage des thèmes, annonce de série, tableau
// général, podium, révélation, titres, joker, arrivées au lobby. Purement visuel : chaque résultat
// est déjà connu (reçu du serveur), rien n'est décidé ici. Aucune dépendance (Web Animations API).
// « Réduire les animations » (réglage système) : anime() ne fait rien, l'état final s'affiche tel quel.
//
// Les propriétés CSS individuelles `translate`/`scale`/`rotate` sont animées plutôt que `transform` :
// elles se composent avec les rotations déjà posées par les styles (podium, bannières...).

import { escapeHtml } from "./shared/format.js";
import { avatarHtml } from "./shared/components.js";

const RESSORT = "cubic-bezier(.34, 1.56, .64, 1)";

export function mouvementReduit() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function anime(element, images, options) {
  if (!element || mouvementReduit()) return null;
  return element.animate(images, { fill: "backwards", easing: "ease-out", ...options });
}

// Fondu de sortie de l'écran précédent (display.js:DUREE_TRANSITION_MS) : une entrée lancée plus tôt
// se jouerait sur un écran encore masqué.
const DELAI_ENTREE_MS = 380;

// ----- Tirage des thèmes en plein écran -----

// Doit rester identique à app/lib/tirage_themes.dart : le téléphone annonce « ton thème est pris »
// au moment où la TV l'arrête, jamais avant. Retourne l'instant (ms) où chaque thème est verrouillé.
export function instantsTirage(nombreRetenus, sansTirage) {
  if (sansTirage) return Array.from({ length: nombreRetenus }, (_, k) => 900 + k * 600);
  const suivant = Math.max(1200, Math.min(2300, Math.floor(12000 / nombreRetenus)));
  return Array.from({ length: nombreRetenus }, (_, k) => 4200 + k * suivant);
}

const DEBUT_ROULETTE_MS = 600;
const DUREE_ENVOL_MS = 450;
// Temps laissé au programme complet avant de rendre l'écran au lobby.
const DUREE_PROGRAMME_MS = 2600;

// onVerrouille(theme) à chaque thème arrêté, onFini() à la fermeture. Retourne une fonction d'arrêt.
export function jouerTirage({ conteneur, themes, retenus, sansTirage, libelle, lettre, onVerrouille, onFini }) {
  const instants = instantsTirage(retenus.length, sansTirage);
  const timers = [];
  const planifier = (fn, ms) => timers.push(setTimeout(fn, ms));
  const couleur = (theme) => Math.max(0, themes.indexOf(theme)) % 4;
  const carte = (theme) => `<div class="tirage-carte tirage-carte--${couleur(theme)}"><span>${escapeHtml(libelle(theme))}</span></div>`;

  conteneur.innerHTML = `
    <h2 class="tirage__titre">${sansTirage ? "Au programme" : "Tirage des thèmes"}</h2>
    <div class="tirage__fenetre"><div class="tirage__bande"></div><i class="tirage__repere" aria-hidden="true"></i></div>
    <ol class="tirage__programme">${retenus
      .map((_, k) => `<li><b>${escapeHtml(lettre(k))}</b><span class="tirage__place"></span></li>`)
      .join("")}</ol>`;
  conteneur.classList.remove("hidden");
  anime(conteneur, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });

  const fenetre = conteneur.querySelector(".tirage__fenetre");
  const bande = conteneur.querySelector(".tirage__bande");
  const places = [...conteneur.querySelectorAll(".tirage__place")];
  const tires = [];

  const centrer = (element) => `translateX(${fenetre.clientWidth / 2 - (element.offsetLeft + element.offsetWidth / 2)}px)`;

  const rouler = (cible, duree) => {
    // Seuls les thèmes encore en jeu défilent, jamais deux fois le même à la suite.
    const candidats = themes.filter((t) => !tires.includes(t));
    const longueur = Math.max(8, Math.round(duree / 110));
    const suite = [cible];
    // Construite à rebours depuis la carte gagnante.
    while (suite.length < longueur) {
      const choix = candidats.filter((t) => t !== suite[0]);
      suite.unshift(choix.length ? choix[Math.floor(Math.random() * choix.length)] : cible);
    }
    const indexCible = suite.length - 1;
    const apres = candidats.filter((t) => t !== cible);
    if (apres.length) suite.push(...[0, 1, 2].map((i) => (i === 1 ? cible : apres[i % apres.length])));
    bande.innerHTML = suite.map(carte).join("");
    const gagnante = bande.children[indexCible];
    const arrivee = centrer(gagnante);
    bande.style.transform = arrivee;
    bande.animate([{ transform: centrer(bande.children[2]) }, { transform: arrivee }], {
      duration: duree,
      easing: "cubic-bezier(.12, .7, .16, 1)",
    });
    return gagnante;
  };

  const verrouiller = (theme, k, origine) => {
    tires.push(theme);
    places[k].innerHTML = carte(theme);
    const posee = places[k].firstElementChild;
    if (origine) {
      // La carte gagnante s'envole de la roulette vers sa place dans le programme.
      const de = origine.getBoundingClientRect();
      const vers = posee.getBoundingClientRect();
      const dx = de.left + de.width / 2 - (vers.left + vers.width / 2);
      const dy = de.top + de.height / 2 - (vers.top + vers.height / 2);
      anime(posee, [{ translate: `${dx}px ${dy}px`, scale: de.width / vers.width }, { translate: "0px 0px", scale: 1 }], {
        duration: DUREE_ENVOL_MS,
        easing: "cubic-bezier(.5, 0, .2, 1)",
      });
    } else {
      anime(posee, [{ opacity: 0, scale: 2, rotate: "-8deg" }, { opacity: 1, scale: 1, rotate: "0deg" }], { duration: 420, easing: RESSORT });
    }
    onVerrouille(theme);
  };

  if (sansTirage) {
    fenetre.classList.add("hidden");
    retenus.forEach((theme, k) => planifier(() => verrouiller(theme, k, null), instants[k]));
  } else {
    let debut = DEBUT_ROULETTE_MS;
    retenus.forEach((theme, k) => {
      const arret = instants[k] - 300; // carte arrêtée au centre, mise en avant avant son envol
      const duree = arret - debut;
      let gagnante = null;
      planifier(() => { gagnante = rouler(theme, duree); }, debut);
      planifier(() => gagnante?.classList.add("tirage-carte--gagnante"), arret);
      planifier(() => verrouiller(theme, k, gagnante), instants[k]);
      debut = instants[k] + DUREE_ENVOL_MS - 50;
    });
  }

  const fermer = () => {
    timers.forEach(clearTimeout);
    conteneur.getAnimations().forEach((a) => a.cancel());
    conteneur.classList.add("hidden");
    conteneur.classList.remove("tirage--complet");
    conteneur.innerHTML = "";
  };
  const dernier = instants[instants.length - 1];
  const fin = dernier + DUREE_PROGRAMME_MS;
  planifier(() => conteneur.classList.add("tirage--complet"), dernier + DUREE_ENVOL_MS);
  planifier(() => anime(conteneur, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" }), fin);
  planifier(() => { fermer(); onFini(); }, fin + 300);
  return fermer;
}

// ----- Annonce de série : machine à sous -----

// Même valeur que app/lib/screens/serie_intro_screen.dart:_delaiThemeSurprise (le téléphone ne dévoile
// pas le thème avant la TV). Tient dans les 5 s d'annonce (host/main.js:DUREE_INTRO_SERIE_MS).
const DUREE_MACHINE_A_SOUS_MS = 2200;

// defilement : libellés des thèmes possibles. Si aucun autre thème n'était possible, ou si le tirage du
// lobby l'a déjà dévoilé (liste vide) : pas de faux suspense, le thème est simplement tamponné.
export function jouerIntroSerie({ lettreEl, themeEl, theme, defilement }) {
  themeEl.textContent = theme;
  if (mouvementReduit()) return () => {};

  anime(lettreEl, [{ opacity: 0, scale: 2.4, rotate: "-12deg" }, { opacity: 1, scale: 1, rotate: "0deg" }], {
    delay: DELAI_ENTREE_MS, duration: 520, easing: RESSORT,
  });

  const autres = [...new Set(defilement)].filter((t) => t !== theme);
  if (autres.length === 0) {
    anime(themeEl, [{ opacity: 0, scale: 1.8 }, { opacity: 1, scale: 1 }], { delay: DELAI_ENTREE_MS + 350, duration: 420, easing: RESSORT });
    return () => {};
  }

  // Rouleau vertical : les noms défilent en ralentissant dans une fenêtre d'une ligne, le bon en dernier.
  const boucle = [...autres, theme];
  const depart = Math.floor(Math.random() * boucle.length);
  const tours = Math.max(1, Math.round(18 / boucle.length));
  const noms = Array.from({ length: depart + tours * boucle.length }, (_, i) => boucle[(i + boucle.length - depart) % boucle.length]);
  themeEl.innerHTML = `<span class="rouleau"><span class="rouleau__bande">${noms.map((n) => `<span>${escapeHtml(n)}</span>`).join("")}</span></span>`;
  themeEl.querySelector(".rouleau__bande").animate(
    [{ transform: "translateY(0)" }, { transform: `translateY(${(-100 * (noms.length - 1)) / noms.length}%)` }],
    { delay: DELAI_ENTREE_MS, duration: DUREE_MACHINE_A_SOUS_MS - DELAI_ENTREE_MS, easing: "cubic-bezier(.15, .65, .25, 1)", fill: "both" }
  );
  const timer = setTimeout(() => {
    themeEl.textContent = theme;
    themeEl.classList.add("serie-intro-theme--tire");
    anime(themeEl, [{ scale: 1.5 }, { scale: 1 }], { duration: 420, easing: RESSORT });
  }, DUREE_MACHINE_A_SOUS_MS);
  return () => {
    clearTimeout(timer);
    themeEl.textContent = theme;
    themeEl.classList.remove("serie-intro-theme--tire");
  };
}

// ----- Tableau général : les scores défilent, puis les lignes se doublent -----

// precedent : point d'historique de référence ({ joueurs, equipes }) ou null — sans lui, les scores
// montent de 0 sans flèche, aucun rang précédent n'étant connu. Les lignes portent data-groupe,
// data-id et data-score (shared/components.js:renderScoreList). Retourne une fonction d'arrêt.
export function jouerTableauGeneral(liste, precedent) {
  const avant = new Map([
    ...(precedent?.joueurs ?? []).map((j) => [`joueurs:${j.playerId}`, j.score]),
    ...(precedent?.equipes ?? []).map((e) => [`equipes:${e.teamId}`, e.score]),
  ]);
  const lignes = [...liste.querySelectorAll("li[data-id]")].map((li) => {
    const cle = `${li.dataset.groupe}:${li.dataset.id}`;
    return { li, groupe: li.dataset.groupe, score: Number(li.dataset.score), avant: avant.get(cle) ?? 0, connu: avant.has(cle) };
  });

  const rang = (groupe, champ, valeur) => groupe.filter((l) => l[champ] > valeur).length;
  for (const nom of ["equipes", "joueurs"]) {
    const groupe = lignes.filter((l) => l.groupe === nom);
    const ordreAvant = [...groupe].sort((a, b) => b.avant - a.avant); // tri stable : ex æquo inchangés
    for (const l of groupe) {
      l.ecart = l.connu ? rang(groupe, "avant", l.avant) - rang(groupe, "score", l.score) : 0;
      l.decalage = precedent ? groupe[ordreAvant.indexOf(l)].li.offsetTop - l.li.offsetTop : 0;
      if (l.ecart !== 0) {
        l.fleche = document.createElement("span");
        l.fleche.className = `score-ecart score-ecart--${l.ecart > 0 ? "monte" : "baisse"}`;
        l.fleche.textContent = l.ecart > 0 ? `▲ ${l.ecart}` : `▼ ${-l.ecart}`;
        l.li.querySelector(".player-row").appendChild(l.fleche);
      }
    }
  }
  if (mouvementReduit()) return () => {};

  const DEBUT_DEFILEMENT = 700;
  const DEFILEMENT = 1100;
  const DEPASSEMENT = 900;
  const pivot = DEBUT_DEFILEMENT + DEFILEMENT;
  // Tant que les lignes n'ont pas bougé, pas de couleurs de podium : elles désigneraient déjà le gagnant.
  liste.classList.add("score-list--en-cours");

  lignes.forEach((l, i) => {
    anime(l.li, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: i * 40 });
    if (l.decalage !== 0) {
      l.li.style.zIndex = l.decalage > 0 ? "2" : "1"; // ceux qui montent passent devant
      anime(l.li, [{ translate: `0px ${l.decalage}px` }, { translate: "0px 0px" }], {
        duration: DEPASSEMENT, delay: pivot, easing: "cubic-bezier(.6, 0, .2, 1.15)",
      });
    }
    anime(l.fleche, [{ opacity: 0, scale: 0 }, { opacity: 1, scale: 1 }], { delay: pivot + DEPASSEMENT, duration: 350, easing: RESSORT });
  });

  const arreterNombres = defilerNombres(
    lignes.map((l) => ({ element: l.li.lastElementChild, de: l.avant, vers: l.score })),
    DEBUT_DEFILEMENT,
    DEFILEMENT
  );
  const timer = setTimeout(() => liste.classList.remove("score-list--en-cours"), pivot + DEPASSEMENT);
  return () => {
    clearTimeout(timer);
    arreterNombres();
    liste.classList.remove("score-list--en-cours");
  };
}

function defilerNombres(cibles, delai, duree) {
  const depart = performance.now() + delai;
  let image = 0;
  const afficher = (avance) => cibles.forEach((c) => { c.element.textContent = String(Math.round(c.de + (c.vers - c.de) * avance)); });
  const pas = (t) => {
    const p = Math.min(1, Math.max(0, (t - depart) / duree));
    afficher(1 - Math.pow(1 - p, 3));
    if (p < 1) image = requestAnimationFrame(pas);
  };
  const finir = () => {
    cancelAnimationFrame(image);
    clearTimeout(filet);
    afficher(1);
  };
  // Filet de sécurité : rAF est ralenti en arrière-plan, la valeur finale est garantie.
  const filet = setTimeout(finir, delai + duree + 100);
  afficher(0);
  image = requestAnimationFrame(pas);
  return finir;
}

// ----- Fin de partie : podium, confettis, courbe qui se trace -----

// Doit rester identique à DUREE_PODIUM_MS (host/main.js, premier titre) et à _dureePodium
// (app/lib/screens/ended_screen.dart, classement masqué sur les téléphones pendant ce temps).
const DUREE_PODIUM_MS = 8000;

// classement : [{ id, nom, score }]. Les ex æquo partagent une marche, la suivante est absente (1, 1, 3).
export function jouerPodium({ conteneur, classement, roster, onFini }) {
  const rang = (c) => classement.filter((x) => x.score > c.score).length;
  const NOMS_MAX = 4;
  const marche = (r) => {
    const occupants = classement.filter((c) => rang(c) === r);
    if (occupants.length === 0) return "";
    const montres = occupants.slice(0, NOMS_MAX);
    const reste = occupants.length - montres.length;
    return `<li class="podium__marche podium__marche--${r + 1}">
      <div class="podium__occupants">
        <div class="podium__avatars">${montres.map((o) => avatarHtml(o.id, o.nom, undefined, roster)).join("")}</div>
        ${montres.map((o) => `<span class="podium__nom">${escapeHtml(o.nom)}</span>`).join("")}
        ${reste > 0 ? `<span class="podium__nom">+${reste}</span>` : ""}
        <b class="podium__score">${occupants[0].score}</b>
      </div>
      <div class="podium__bloc">${r + 1}</div>
    </li>`;
  };
  conteneur.innerHTML = `<ol class="podium__marches">${[1, 0, 2].map(marche).join("")}</ol>`;
  conteneur.classList.remove("hidden");

  const PREMIER_MS = 4200;
  for (const [place, delay] of [[3, 600], [2, 2100], [1, PREMIER_MS]]) {
    const li = conteneur.querySelector(`.podium__marche--${place}`);
    if (!li) continue;
    anime(li.querySelector(".podium__bloc"), [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], {
      delay, duration: 500, easing: "cubic-bezier(.3, 1.3, .5, 1)",
    });
    anime(li.querySelector(".podium__occupants"), [{ opacity: 0, translate: "0px -120px" }, { opacity: 1, translate: "0px 0px" }], {
      delay: delay + 400, duration: 550, easing: RESSORT,
    });
  }
  const timers = [setTimeout(lancerConfettis, PREMIER_MS + 700)];
  const fermer = () => {
    timers.forEach(clearTimeout);
    conteneur.classList.add("hidden");
    conteneur.innerHTML = "";
  };
  timers.push(setTimeout(() => { fermer(); onFini(); }, DUREE_PODIUM_MS - 200));
  return fermer;
}

function lancerConfettis() {
  if (mouvementReduit()) return;
  const couche = document.createElement("div");
  couche.className = "confettis";
  document.body.appendChild(couche);
  const couleurs = ["var(--mustard)", "var(--coral)", "var(--cobalt)", "var(--good)"];
  for (let i = 0; i < 90; i++) {
    const c = document.createElement("i");
    c.style.left = `${Math.random() * 100}%`;
    c.style.background = couleurs[i % couleurs.length];
    couche.appendChild(c);
    c.animate(
      [
        { transform: "translate(0, -5vh) rotate(0deg)" },
        { transform: `translate(${(Math.random() - 0.5) * 30}vw, 108vh) rotate(${360 + Math.random() * 900}deg)` },
      ],
      { duration: 2200 + Math.random() * 1500, delay: Math.random() * 500, easing: "cubic-bezier(.25, .4, .7, 1)", fill: "both" }
    );
  }
  setTimeout(() => couche.remove(), 4400);
}

export function tracerCourbes(conteneur) {
  const DUREE = 1800;
  conteneur.querySelectorAll(".score-chart-line").forEach((ligne) => {
    const longueur = ligne.getTotalLength();
    anime(ligne, [
      { strokeDasharray: `${longueur}`, strokeDashoffset: `${longueur}` },
      { strokeDasharray: `${longueur}`, strokeDashoffset: "0" },
    ], { duration: DUREE, easing: "linear" });
  });
  const points = [...conteneur.querySelectorAll(".score-chart-dot")];
  const maxX = Math.max(1, ...points.map((p) => Number(p.getAttribute("cx"))));
  points.forEach((p) => {
    anime(p, [{ opacity: 0 }, { opacity: 1 }], { delay: (DUREE * Number(p.getAttribute("cx"))) / maxX, duration: 200 });
  });
}

// ----- Révélation : la pochette mystère se retourne, puis les résultats tombent un par un -----

export function jouerRevelation({ cadre, texte, badges }) {
  cadre.querySelector(".cover-dos")?.remove();
  if (mouvementReduit()) return;
  const dos = document.createElement("span");
  dos.className = "cover-dos cover-frame--eq";
  dos.innerHTML = `<span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;
  cadre.appendChild(dos);

  const DEBUT = DELAI_ENTREE_MS + 150;
  const DUREE = 800;
  const TRANCHE = 0.4; // carte de profil : le dos laisse place à la pochette
  const p = "perspective(900px)";
  cadre.getAnimations().forEach((a) => a.cancel());
  anime(cadre, [
    { transform: `${p} rotateY(0deg)`, easing: "ease-in" },
    { transform: `${p} rotateY(90deg)`, offset: TRANCHE },
    { transform: `${p} rotateY(-90deg)`, offset: TRANCHE, easing: RESSORT },
    { transform: `${p} rotateY(0deg)` },
  ], { delay: DEBUT, duration: DUREE, easing: "linear" });
  setTimeout(() => dos.remove(), DEBUT + DUREE * TRANCHE);

  const pochetteVisible = DEBUT + DUREE * TRANCHE + 150;
  anime(texte, [{ opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1 }], { delay: pochetteVisible, duration: 450, easing: RESSORT });
  // Jamais plus de 1,6 s au total, même à quinze joueurs (délai d'enchaînement réglable).
  const lignes = [...badges.children];
  const pas = Math.min(240, 1600 / Math.max(1, lignes.length));
  lignes.forEach((li, i) => {
    anime(li, [{ opacity: 0, translate: "0px -40px", scale: 1.3 }, { translate: "0px 0px", scale: 1 }], {
      delay: pochetteVisible + 400 + i * pas, duration: 380, easing: RESSORT,
    });
  });
}

// ----- Titres de fin de partie : une carte qu'on retourne -----

export function jouerTitre(panneau, nomsEl) {
  anime(panneau, [
    { transform: "perspective(1200px) rotateX(-95deg)", opacity: 0 },
    { transform: "perspective(1200px) rotateX(0deg)", opacity: 1 },
  ], { duration: 650, easing: RESSORT });
  // Le nom du lauréat arrive après l'intitulé : le temps de se demander à qui il revient.
  anime(nomsEl, [{ opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1 }], { delay: 1000, duration: 450, easing: RESSORT });
}

// ----- Joker : la carte traverse l'écran -----

export function jouerJoker(banniere, duree) {
  banniere.getAnimations().forEach((a) => a.cancel());
  anime(banniere, [
    { translate: "-110vw 0px", rotate: "-25deg", easing: "cubic-bezier(.2, 1.1, .4, 1)" },
    { translate: "0vw 0px", rotate: "0deg", offset: 0.22 },
    { translate: "0vw 0px", rotate: "0deg", offset: 0.8, easing: "cubic-bezier(.6, 0, .9, .4)" },
    { translate: "110vw 0px", rotate: "25deg" },
  ], { duration: duree, fill: "both", easing: "linear" });
}

// ----- Arrivées au lobby -----

const DUREE_ARRIVEE_MS = 650;
const arrivees = new Map(); // playerId -> instant d'arrivée

// La liste est reconstruite à chaque changement : l'animation d'un joueur arrivé juste avant reprend
// là où elle en était au lieu d'être coupée. Un joueur parti puis revenu rebondit à nouveau.
export function animerArrivees(liste, ids) {
  for (const id of [...arrivees.keys()]) if (!ids.includes(id)) arrivees.delete(id);
  ids.forEach((id, i) => {
    if (!arrivees.has(id)) arrivees.set(id, performance.now());
    const ecoule = performance.now() - arrivees.get(id);
    if (ecoule >= DUREE_ARRIVEE_MS) return;
    const animation = anime(liste.children[i], [
      { opacity: 0, translate: "0px -90px", easing: "ease-in" },
      { opacity: 1, translate: "0px 0px", offset: 0.5, easing: "ease-out" },
      { opacity: 1, translate: "0px -18px", offset: 0.72, easing: "ease-in" },
      { opacity: 1, translate: "0px 0px" },
    ], { duration: DUREE_ARRIVEE_MS, easing: "linear" });
    if (animation) animation.currentTime = ecoule;
  });
}
