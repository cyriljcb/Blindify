"""
Exclut des morceaux ou des artistes entiers du catalogue (2026-11-14) : les retire de tracks.json
ET les ajoute à data/exclusions.json, pour que la synchronisation (sync_daily.py ->
download_audio.py) ne les réimporte jamais, même s'ils restent dans une playlist Spotify suivie.

Simulation par défaut : rien n'est écrit sans --apply.

Usage :
    python exclure_morceaux.py --id SPOTIFY_ID [SPOTIFY_ID ...] --raison "peu connu"
    python exclure_morceaux.py --artiste "K3" [--artiste "De Smurfen"] --raison "musique pour enfants"
    python exclure_morceaux.py --fichier liste.json --raison "..."   # [{"id": ...}] ou ["id", ...]
    ... --apply

Les fichiers audio/cover des morceaux retirés ne sont pas supprimés (listés à la fin) — les effacer
du Pi est une décision séparée. Une exclusion se retire en éditant exclusions.json à la main.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

from tracks_io import (
    EXCLUSIONS_PATH,
    FiltreExclusions,
    artistes,
    charger_exclusions,
    ecrire_json_atomique,
    lire_json,
    normaliser_texte,
)

DATA_DIR = Path(__file__).parent.parent
TRACKS_JSON_PATH = DATA_DIR / "tracks.json"


def ids_depuis_fichier(path: str) -> list[str]:
    donnees = lire_json(Path(path))
    return [d if isinstance(d, str) else d.get("id") or d.get("spotifyId") for d in donnees]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--id", nargs="*", default=[], help="Id(s) Spotify de morceaux à exclure")
    parser.add_argument("--artiste", action="append", default=[], help="Artiste à exclure entièrement (répétable)")
    parser.add_argument("--fichier", help="Fichier JSON d'ids à exclure")
    parser.add_argument("--raison", required=True, help="Pourquoi (gardé dans exclusions.json)")
    parser.add_argument("--apply", action="store_true", help="Écrit tracks.json et exclusions.json (sinon simulation)")
    args = parser.parse_args()

    ids = set(args.id) | (set(ids_depuis_fichier(args.fichier)) if args.fichier else set())
    ids.discard(None)
    if not ids and not args.artiste:
        sys.exit("Rien à exclure : donner --id, --artiste ou --fichier.")

    tracks = lire_json(TRACKS_JSON_PATH)
    exclusions = charger_exclusions()
    aujourdhui = date.today().isoformat()

    par_id = {t["id"]: t for t in tracks}
    inconnus = sorted(i for i in ids if i not in par_id)
    ids_deja = {m["spotifyId"] for m in exclusions["morceaux"]}
    for i in sorted(ids - ids_deja):
        t = par_id.get(i, {})
        exclusions["morceaux"].append({"spotifyId": i, "artist": t.get("artist", ""), "title": t.get("title", ""),
                                       "raison": args.raison, "date": aujourdhui})

    artistes_deja = {normaliser_texte(a["artist"]) for a in exclusions["artistes"]}
    for nom in args.artiste:
        if normaliser_texte(nom) not in artistes_deja:
            exclusions["artistes"].append({"artist": nom, "raison": args.raison, "date": aujourdhui})
            artistes_deja.add(normaliser_texte(nom))

    filtre = FiltreExclusions(exclusions)
    retires = [t for t in tracks if filtre.raison(t)]
    ids_retires = {t["id"] for t in retires}
    restants = [t for t in tracks if t["id"] not in ids_retires]
    pieges = 0
    for t in restants:
        avant = t.get("trapWith") or []
        apres = [x for x in avant if x not in ids_retires]
        if len(apres) != len(avant):
            pieges += len(avant) - len(apres)
            t["trapWith"] = apres

    for t in retires:
        print(f"  - {', '.join(artistes(t))} - {t['title']}  [{filtre.raison(t)}]")
    if inconnus:
        print(f"Ids absents de tracks.json (exclus quand même de la synchro) : {', '.join(inconnus)}")
    for nom in args.artiste:
        if not any(normaliser_texte(nom) in {normaliser_texte(a) for a in artistes(t)} for t in retires):
            print(f"Attention : aucun morceau du catalogue n'est crédité à « {nom} » (orthographe ?).")
    print(f"\n{len(retires)} morceau(x) retiré(s) de tracks.json ({len(tracks)} -> {len(restants)}), "
          f"{pieges} trapWith nettoyé(s). exclusions.json : {len(exclusions['morceaux'])} morceau(x), "
          f"{len(exclusions['artistes'])} artiste(s).")
    fichiers = [p for t in retires for p in (t.get("filePath"), t.get("coverPath")) if p]
    if fichiers:
        print(f"Fichiers audio/cover conservés ({len(fichiers)}) : à supprimer à part si besoin.")

    if not args.apply:
        print("Simulation : rien n'a été écrit. Relancer avec --apply.")
        return
    ecrire_json_atomique(EXCLUSIONS_PATH, exclusions)
    ecrire_json_atomique(TRACKS_JSON_PATH, restants)
    print(f"{TRACKS_JSON_PATH} et {EXCLUSIONS_PATH} mis à jour. Penser à commit + redémarrer le backend.")


if __name__ == "__main__":
    main()
