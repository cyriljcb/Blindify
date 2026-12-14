# Architecture — Blindtest v2 (Blindify)

Document de synthèse des décisions d'architecture prises pendant le brainstorming. Sert de référence pour l'implémentation.

## 1. Vue d'ensemble

Évolution du projet Blindify existant (Spring Boot + Angular) vers une nouvelle stack :

- **Backend** : ASP.NET Core + SignalR (réécriture complète, remplace Spring Boot)
- **Stockage audio** : fichiers locaux téléchargés depuis YouTube (playlist récupérée via l'API Spotify pour les métadonnées), stockés sur un HDD 2 To branché au Raspberry Pi
- **Séparation données éditoriales / état runtime** : `tracks.json` (métadonnées, édité via le tableur) et `stats.json` (compteurs runtime type `playCount`) sont deux fichiers distincts, pour ne jamais risquer d'écraser l'un en manipulant l'autre (voir section 4)
- **Client host** : page web ouverte sur un ordinateur, affiche l'état du jeu et joue l'audio via une seule enceinte physique
- **Client joueur** : app Flutter sur téléphone, sert de buzzer/interface de réponse, ne reçoit jamais l'audio
- **Usage** : réseau local uniquement (WiFi maison), pas d'accès distant prévu

### Pourquoi pas l'API Spotify pour l'audio

L'API Spotify ne permet pas de télécharger l'audio des morceaux, et même les extraits 30s (`preview_url`) sont dépréciés depuis fin 2024 et peu fiables. L'API Spotify est donc utilisée uniquement pour la découverte de playlist et les métadonnées (titre, artiste, album, genres). L'audio est ensuite téléchargé depuis YouTube (usage strictement privé/local — techniquement contraire aux ToS YouTube, à garder en tête).

## 2. Topologie de déploiement

```
┌─────────────────────────────┐
│      Raspberry Pi 5          │
│  ┌────────────────────────┐  │
│  │ Backend ASP.NET Core    │  │
│  │ + SignalR Hub           │  │
│  └────────────────────────┘  │
│  ┌────────────────────────┐  │
│  │ tracks.json (source de  │  │
│  │ vérité, chargé en RAM)  │  │
│  └────────────────────────┘  │
│  ┌────────────────────────┐  │
│  │ HDD 2 To — fichiers     │  │
│  │ audio (MP3 ~192 kbps)   │  │
│  └────────────────────────┘  │
└──────────────┬───────────────┘
               │ réseau local (WiFi)
     ┌─────────┼─────────────┐
     │                       │
┌────▼─────────┐    ┌────────▼────────┐
│  PC (host)    │    │  Téléphones     │
│  page web,    │    │  app Flutter,   │
│  audio local  │    │  buzzer/réponse │
│  sur enceinte │    │  pas d'audio    │
└───────────────┘    └─────────────────┘
```

Le backend reste toujours actif sur le Raspberry Pi (déjà utilisé comme homelab). Aucune synchronisation de fichiers à faire avant une partie : le PC host et les téléphones se connectent simplement à l'IP du Pi sur le réseau local.

### Dockerisation

Seul le **backend** est dockerisé. Le frontend (app Flutter et page web du host) n'est jamais construit/transformé par Docker — ce sont de simples fichiers consommés nativement (téléphone / navigateur) via le réseau. La dockerisation ne change donc rien au modèle de jeu ni au contrat SignalR ; c'est purement une question de déploiement.

Depuis le retour utilisateur du 2026-08-24, `host/` (page web du panneau de contrôle) est monté en volume comme `tracks.json`/audio/covers et servi tel quel en fichiers statiques par le backend — pas besoin de gérer ce dossier séparément sur le PC du host, un navigateur pointé sur `http://<ip-du-pi>:5000/` suffit (`display.html` à `http://<ip-du-pi>:5000/display.html`). Ça reste de simples fichiers statiques, aucune étape de build : ce n'est pas "dockeriser le frontend" au sens de CLAUDE.md, juste les servir au même titre que `/files` ci-dessous. Voir `docs` : ce mapping est optionnel (`Host:StaticPath` absent ou dossier introuvable = ignoré silencieusement), donc sans effet sur les tests d'intégration (`WebApplicationFactory`) ni sur qui lance juste l'API sans avoir `host/` sous la main.

Points d'attention :

- **Les données ne sont jamais copiées dans l'image** : `tracks.json`, les fichiers audio et les covers sont montés en volume depuis le HDD 2 To du Pi, pas *baked* dans l'image Docker. Ça permet d'ajouter des morceaux sans reconstruire l'image.
- **Port SignalR exposé sur le LAN** : publication du port du conteneur vers le réseau local (ex. `-p 5000:8080`), pas besoin de tunnel externe (ngrok, utilisé sur l'ancien Blindify) puisque l'usage reste local.
- **Politique de redémarrage** : `restart: unless-stopped` pour survivre à un reboot du Pi, cohérent avec le reste du homelab.
- **CORS** : le backend doit autoriser les origines des clients LAN (IP du PC host, éventuellement de l'app Flutter si elle passe par du HTTP avant l'upgrade WebSocket) — pas besoin d'un CORS ouvert à tout internet vu l'usage strictement local.

`docker-compose.yml` (à la racine du repo, voir ce fichier pour la version à jour) :

```yaml
services:
  backend:
    build: ./backend
    container_name: blindify-backend
    restart: unless-stopped
    ports:
      - "5000:8080"
    volumes:
      - /mnt/hdd2to/blindify/tracks.json:/data/tracks.json:ro
      - /mnt/hdd2to/blindify/stats.json:/data/stats.json
      - /mnt/hdd2to/blindify/audio:/data/audio:ro
      - /mnt/hdd2to/blindify/covers:/data/covers:ro
      - ./host:/host:ro
    environment:
      - ASPNETCORE_ENVIRONMENT=Production
      - Data__TracksPath=/data/tracks.json
      - Data__StatsPath=/data/stats.json
      - Data__AudioPath=/data/audio
      - Data__CoversPath=/data/covers
      - Data__RootPath=/data
      - Host__StaticPath=/host
```

Seuls les dossiers `audio/` et `covers/` (`Data__AudioPath`, `Data__CoversPath`) sont servis en fichiers statiques, sous `/files/audio` et `/files/covers` — c'est ce qui permet au host de lire l'audio par HTTP (`GET /files/audio/xxx.mp3`), les chemins de `tracks.json` étant déjà relatifs à cette racine. **Audit 2026-11-10** : toute la racine `/data` était servie auparavant (`tracks.json`, `stats.json`, `flags.json` et les logs du jour, qui contiennent le `TrackId` de chaque round) — un téléphone pouvait y lire la réponse. Les téléphones ne reçoivent par ailleurs plus aucun `TrackId` avant le reveal (options QCM opaques, section 10), donc ne peuvent pas deviner l'URL d'un MP3. CORS n'accepte que les origines locales (adresses privées, `localhost`, `*.local`, `null`). `Host__StaticPath` (`./host` monté sur `/host`) est servi à la racine (`/`) — `index.html` en document par défaut, `display.html` et les autres fichiers (`app.js`, `style.css`, `vendor/`...) à leur chemin habituel.

Les volumes audio/covers/host sont montés en lecture seule (`ro`) côté conteneur — les scripts de préparation des données (sync Spotify, téléchargement YouTube, export/import CSV) et les modifications de `host/` se font directement sur le disque/Git, en dehors de Docker, donc le conteneur n'a besoin que de lire.

Le backend reste toujours actif sur le Raspberry Pi (déjà utilisé comme homelab). Aucune synchronisation de fichiers à faire avant une partie : le PC host et les téléphones se connectent simplement à l'IP du Pi sur le réseau local.

### Redémarrage à distance (retour utilisateur)

`POST /api/admin/restart` (payload `{ "password": "..." }`) permet de relancer le backend depuis la page host sans accès physique/SSH au Pi. N'arrête que le **process** ASP.NET Core (`IHostApplicationLifetime.StopApplication()`) — c'est la politique `restart: unless-stopped` ci-dessus qui relance ensuite le conteneur, pas cet endpoint. Protégé par un mot de passe (`Admin:RestartPassword`, variable d'environnement `Admin__RestartPassword` / `BLINDIFY_RESTART_PASSWORD` côté `docker-compose.yml`) : vide par défaut, l'endpoint répond alors `503` et reste désactivé — le réseau local n'est pas jugé assez fermé pour exposer un arrêt de process sans contrôle. Comparaison mot de passe à temps constant (`CryptographicOperations.FixedTimeEquals`). Toute partie en cours est perdue (état 100 % en mémoire, pas de persistance) : la page host affiche un avertissement explicite avant de demander confirmation.

### Contrôle admin depuis l'app Flutter (retour utilisateur)

`GameHub.AuthenticateAdmin(password)` permet à une connexion déjà associée à une partie (JoinGame préalable) de déclencher pause/reprise/tableau général/fin de partie depuis l'app Flutter (réglages), sans avoir à se déplacer jusqu'au PC host. Protégé par un mot de passe dédié (`Admin:RemoteControlPassword`, variable d'environnement `Admin__RemoteControlPassword` / `BLINDIFY_ADMIN_PASSWORD` côté `docker-compose.yml`), **distinct** de `Admin:RestartPassword` — même défaut vide = désactivé, même comparaison à temps constant. Le rôle est porté par le joueur (`Player.EstAdmin`) — **audit 2026-11-10** : il était lié au `ConnectionId` et perdu à chaque micro-coupure alors que l'UI admin restait affichée ; il survit désormais aux reconnexions et est renvoyé dans `JoinGame`/`EtatCourant` (`estAdmin`). Au plus 5 essais de mot de passe par connexion. Contrairement à `RejoinAsHost`/`HostConnectionId`, plusieurs admins peuvent coexister avec le host web sans jamais lui retirer la main — les actions restant exclusives au host (`StartRound`, `ConfigurerPartie`, `CreateGame`, lecture audio) continuent de passer par `ResoudreSessionHost`, celles ouvertes à l'admin (`PauseGame`/`ResumeGame`/`ShowLeaderboard`/`EndGame`) par `ResoudreSessionHostOuAdmin`. Ces actions ne font que diffuser l'évènement habituel (`GamePaused`, etc.) à tout le groupe — le host web réagit exactement comme s'il avait cliqué lui-même, l'audio ne transite jamais par le téléphone. Non persisté côté serveur au-delà de la session en mémoire : un redémarrage du backend ou `QuitterPartie` retire le rôle.

### Nom local au lieu de l'IP (mDNS/Bonjour)

Retour utilisateur (2026-08-25) : taper l'IP du Pi depuis un iPhone est pénible. Pas besoin d'un vrai serveur DNS local (overkill pour un usage familial) — le mDNS (Bonjour) suffit et est nativement supporté par iOS/Safari et macOS, sans rien installer côté client.

- Sur le Pi : `sudo raspi-config` → *System Options* → *Hostname*, renommer en `pi` (avahi-daemon, qui fait tourner le mDNS, est généralement déjà présent et actif par défaut sur Raspberry Pi OS — vérifier avec `systemctl status avahi-daemon`, sinon `sudo apt install avahi-daemon`).
- L'app devient joignable en `http://pi.local:5000` (panneau de contrôle) et `http://pi.local:5000/display.html` (écran public), à la place de l'IP.
- Config système sur le Pi, **aucun changement côté backend/Docker** : avahi tourne sur l'hôte, pas dans le conteneur, et n'a besoin de rien savoir du port publié.
- Limite : dépend du support mDNS du réseau Wi-Fi — impeccable sur une box/routeur familial classique, plus capricieux si le réseau isole les clients entre eux (peu probable en usage domestique).

### Découverte automatique du serveur (scan du sous-réseau)

Retour utilisateur (2026-11-01) : `pi.local` n'est pas résolu sur certains Android, même avec le `MulticastLock`, et l'IP DHCP du Pi change d'un lieu à l'autre. L'app cherche donc le serveur toute seule sur le réseau local :

- Backend : `GET /api/ping` → `{"service":"blindify"}` (réponse minimale, sans accès aux données).
- App (`services/decouverte_serveur.dart`) : pour chaque interface IPv4 privée du téléphone, interroge en parallèle les 254 adresses du /24 sur `:5000/api/ping` (800 ms max par adresse, ~1-2 s au total) et garde la première qui répond `blindify`.
- Déclenchement : automatiquement au démarrage si la dernière adresse connue ne répond pas (ou au premier lancement), et via le bouton « Chercher le serveur sur le Wi-Fi » de l'écran de connexion.
- Pourquoi pas un broadcast UDP : le backend tourne en réseau Docker bridge, et un paquet broadcast n'est pas relayé au conteneur par un mapping de port (la règle DNAT de Docker ne vise que les adresses locales). Il aurait fallu `network_mode: host` ou un répondeur hors Docker ; le scan HTTP marche partout où l'app peut joindre le Pi, sans rien changer à `docker-compose.yml`.
- Limite : suppose un masque /24 (le cas de quasiment toutes les box et du partage de connexion Android).

### Mettre à jour l'app Android sans câble

Retour utilisateur (2026-08-27) : mettre à jour l'app sur les téléphones des joueurs obligeait à rebrancher chacun sur le poste qui fait tourner le serveur pendant les sessions. Puisque `host/` est déjà servi en statique à la racine (voir "Dockerisation" ci-dessus, actif aussi quand le serveur tourne en dev sur ce poste), il suffit d'y déposer l'APK.

**V2** : `app/scripts/build_release.ps1` fait le build, la copie vers `host/blindify.apk` **et** l'écriture de `host/apk_version.json` en une seule commande (lit `version: X.Y.Z+N` directement dans `pubspec.yaml`, donc les deux fichiers ne peuvent plus désynchroniser comme avec l'ancienne procédure manuelle en plusieurs étapes) :

```
cd app && .\scripts\build_release.ps1
```

Chaque téléphone Android visite `http://<ip-du-poste>:5000/blindify.apk` (ou `http://pi.local:5000/blindify.apk` une fois le mDNS en place) depuis son navigateur et installe (autoriser "sources inconnues" une fois par téléphone). Ni `host/blindify.apk` ni `host/apk_version.json` ne sont commités (voir `.gitignore` — état de déploiement, pas du code, et trop volumineux/vite obsolète pour l'APK). `Program.cs` mappe explicitement `.apk` → `application/vnd.android.package-archive` pour ce dossier, sans quoi le middleware de fichiers statiques renvoie 404 (extension absente du `FileExtensionContentTypeProvider` par défaut). Signé avec la clé debug du poste (`build.gradle`, stable d'un build à l'autre sur cette machine) : les mises à jour s'installent par-dessus sans désinstallation préalable.

**Détection automatique d'une mise à jour disponible** (retour utilisateur) : l'app compare son propre build (`PackageInfo`, reflète `pubspec.yaml` au moment du build) à `host/apk_version.json` — un bandeau apparaît dès le lancement si le serveur a un build plus récent (voir `services/update_checker.dart`).

**Mise à jour intégrée** (retour utilisateur 2026-10-17 — passer par le navigateur empilait les APK dans « Téléchargements ») : depuis la 1.0.11, le bouton « Mettre à jour » (bandeau, réglages, écran de connexion) télécharge l'APK dans le cache privé de l'app, toujours sous le même nom (`services/apk_update.dart`, avancement affiché), puis ouvre directement l'installeur Android via `open_filex` (son `FileProvider`). Le fichier est supprimé au démarrage suivant. Permission `REQUEST_INSTALL_PACKAGES` dans le manifeste : la première fois, Android demande d'autoriser Blindify à installer des applis ; la confirmation « Mettre à jour » reste obligatoire à chaque fois. Les permissions médias qu'ajoute `open_filex` sont retirées (`tools:node="remove"`). En cas d'échec, repli automatique sur le navigateur (ancien fonctionnement). Les téléphones encore en 1.0.10 ou avant passent une dernière fois par le navigateur pour installer la 1.0.11.

### Jouer depuis un iPhone (version web, `/play`)

Pas d'app installable sans compte Apple Developer/Xcode : les iPhone jouent dans Safari, avec la version web de l'app servie par le backend (`Play:StaticPath`).

- **Rejoindre** (2026-12-14) : la TV affiche au lobby un second QR « iPhone », simple lien `http://<pi>:5000/play/?code=XXXXX` à scanner avec l'appareil photo. L'app se connecte au serveur qui a fourni la page et pré-remplit le code ; il ne reste que le pseudo. Un même lien n'est pris en compte qu'une fois, pour qu'un onglet rechargé revienne dans la partie (`services/version_web.dart`, `GameConnection._lireCodeDuLien`). QR masqué si le host est ouvert en `localhost`.
- **Sans Internet** : moteur d'affichage (`--no-web-resources-cdn`) et polices (`app/assets/google_fonts`, `app/assets/fonts`) sont servis par le Pi. Un caractère absent de ces polices (emoji dans un pseudo) reste illisible hors ligne.
- **Limites de Safari en `http://`** : pas de caméra (scan masqué sur le web), pas d'anti-veille garanti (régler le verrouillage automatique sur « Jamais »), pas de vibration.
- **Build** : `cd app && .\scripts\build_web.ps1`, puis copie de `app/build/web` sur le Pi à chaque déploiement de l'app (voir le skill `blindify-deploy`).

## 3. Pipeline de préparation des données

1. **Récupération playlist** : appel API Spotify pour obtenir les morceaux d'une playlist (titre, artiste, album, ID Spotify).
2. **Enrichissement automatique des genres** : pour chaque artiste unique, appel batché (jusqu'à 50 artistes/requête) à `GET /artists` pour récupérer le champ `genres`. Peu de requêtes nécessaires même pour ~1000 morceaux.
3. **Tags thématiques manuels/semi-automatiques** : les genres Spotify (champ `genres`, trop nombreux/bruités — ~220 valeurs distinctes sur le catalogue actuel, voir section 6) ne conviennent pas tels quels à un sélecteur de thème joueur. `tags` regroupe ça en catégories grossières, peuplées via un passage assisté (script de bucketing par mots-clés sur `genres`, avec table d'exceptions pour les cas ambigus — ex. "singer-songwriter"/"folk" couvrent en pratique des artistes anglophones malgré l'intuition, pas de la chanson française) : une décennie (`annees-1970` … `annees-2020`, `avant-1970`) déduite de `year`, un genre large (`pop`, `rock`, `rap`, `eurodance`, `electro`, `funk-disco`, `rnb-soul`, `variete-francaise`, `latino`, `monde` — liste revue le 2026-10-25, voir la règle du genre large section 11) déduit de `genres`, plus des tags ad hoc posés à la main (`disney`, `film-serie` — voir section 6, « tags œuvre »). Un morceau peut porter plusieurs tags à la fois (ex. `["annees-2010", "variete-francaise"]`). Toujours avec relecture humaine du résultat avant mise en prod, le bucketing par mots-clés reste faillible sur les cas rares.
4. **Téléchargement audio** : pour chaque morceau, recherche + téléchargement YouTube (ex. via yt-dlp), fichier stocké sur le HDD, chemin enregistré dans `tracks.json`.
   - **Validation du matching** : parmi les résultats de recherche, ceux dont le titre sent la version live/acoustique/remix/cover sont écartés en priorité (`data/scripts/live_keywords.py`, retour utilisateur du 2026-08-25 — une version live coupée à la bonne durée n'était jamais repérée par le seul filtre de durée ci-dessous). Le candidat retenu doit ensuite avoir une durée proche de `durationMs` (Spotify), tolérance ±5-10s. Tout écart au-delà flague le morceau comme "à vérifier manuellement" plutôt que de l'intégrer tel quel au catalogue.
   - **Audit du catalogue déjà téléchargé** : `data/scripts/audit_live_versions.py` récupère (sans les télécharger) les titres YouTube réels des morceaux déjà présents dans `tracks.json` et exporte en CSV ceux qui matchent un mot-clé suspect — pour repérer après coup ce que le filtre ci-dessus n'aurait pas attrapé avant sa mise en place. Résultats mis en cache (`output/live_audit_cache.json`), lecture seule sur `tracks.json`.
5. **Téléchargement de la pochette d'album** : Spotify fournit l'URL de la cover via `album.images` (plusieurs résolutions). Téléchargée une fois et stockée localement à côté du fichier audio, chemin enregistré dans `tracks.json` — utilisée pour l'esthétique des écrans de jeu (écran de révélation, tableau général, etc.).

### Exclusions (`data/exclusions.json`, 2026-11-14)

Morceaux et artistes retirés volontairement du catalogue (inconnus du public, musique pour enfants…) alors qu'ils restent dans une playlist Spotify suivie : sans cette liste, la synchronisation suivante les réimporterait. Versionné comme `tracks.json`, lu **uniquement par les scripts** (jamais par le backend, pas monté dans Docker).

```json
{
  "morceaux": [{ "spotifyId": "…", "artist": "BLØF", "title": "Omarm", "raison": "peu connu en France", "date": "2026-11-14" }],
  "artistes": [{ "artist": "K3", "raison": "musique pour enfants", "date": "2026-11-14" }]
}
```

- `download_audio.py` (donc `sync_daily.py`) saute tout morceau exclu : même id Spotify, **ou** même clé titre + premier artiste que pour la détection des doublons (`tracks_io.cle_doublon` — la même chanson revient souvent par un autre album ou une compilation, avec un autre id), **ou** l'un de ses artistes crédités est exclu (comparaison normalisée : `&`/`et`/`and`, accents, casse).
- `data/scripts/exclure_morceaux.py --id … | --artiste … | --fichier … --raison "…"` retire les morceaux concernés de `tracks.json` (et nettoie les `trapWith` qui pointaient vers eux) **et** les ajoute à `exclusions.json`. Simulation par défaut, `--apply` pour écrire. Les fichiers audio/covers ne sont pas supprimés.
- Retirer une exclusion : éditer `exclusions.json` à la main ; le morceau revient à la synchronisation suivante.

### Estimation espace disque

Pour ~1000 morceaux en MP3 192 kbps (largement suffisant pour un blindtest, surtout si seuls les 15-20 premières secondes sont jouées) : **~5 Go au total**. Le HDD 2 To est largement surdimensionné pour ce cas d'usage.

## 4. Schéma `tracks.json`

```json
{
  "id": "a1b2c3",
  "title": "Under the Sea",
  "artist": "Samuel E. Wright",
  "artists": ["Samuel E. Wright"],
  "album": "The Little Mermaid",
  "spotifyId": "3n3Ppam7vgaVa1iaRUc9Lp",
  "youtubeId": "PT2_F-1esPk",
  "durationMs": 174000,
  "genres": ["disney", "soundtrack"],
  "tags": ["disney", "annees-1990"],
  "trapWith": ["idAutreMorceau1", "idAutreMorceau2"],
  "trapTextArtist": null,
  "year": 1989,
  "filePath": "audio/a1b2c3.mp3",
  "coverPath": "covers/a1b2c3.jpg",
  "refrainStartMs": null,
  "addedAt": "2026-08-06T10:00:00Z"
}
```

- `artists` : (audit 2026-11-10, facultatif) liste des artistes crédités, un par élément — prioritaire sur le découpage de `artist` par virgule, qui coupait en deux « Earth, Wind & Fire » ou « Tyler, The Creator ». Rempli par les scripts d'import (Spotify fournit la liste) et par `data/scripts/corriger_catalogue.py` pour les anciennes entrées ; absent = repli sur le découpage de `artist` (`AuteurVariantes`). `artist` reste le texte affiché au reveal.
- `genres` : rempli automatiquement depuis Spotify (par artiste).
- `tags` : thèmes personnalisés (décennie + genre large + ad hoc), remplis manuellement ou semi-automatiquement — voir section 3, point 3.
- `trapWith` : IDs de morceaux fréquemment confondus (ex. Axel F / Crazy Frog), utilisés pour générer des QCM pièges.
- `oeuvre` : optionnel, absent par défaut. Nom du film/de la série dont est tiré le morceau, saisi à la main (ou via `data/scripts/fetch_spotify_search.py`) — réponse attendue en cible `Film`, prioritaire sur la déduction depuis `album` (`FilmNameResolver`). Indispensable pour le tag `film-serie`, où l'album est rarement la BO (Friends → album « L.P. » des Rembrandts) ; facultatif pour `disney`, où il corrige les albums de compilation.
- `trapTextArtist` : optionnel, `null` par défaut. Leurre texte **inventé à la main** pour la cible Auteur (ex. Bastille - Pompéi -> "Baptiste") — contrairement à `trapWith`, ne référence aucun morceau réel du catalogue, juste un nom d'artiste plausible mais fictif affiché à la place d'un distracteur tiré au sort. Voir section 6 (probabilité dédiée, volontairement basse pour ne pas devenir injuste).
- `coverPath` : pochette d'album téléchargée localement depuis Spotify, utilisée sur les écrans de jeu pour l'esthétique.
- `title` : nettoyé à l'import (voir section 3) des suffixes d'édition ("- Radio Edit", "- ... Remix", "(feat. ...)", "(with ...)", "- From \"Film\"", "- Acoustic; Live at …") — trop de bruit dans le titre le rend impossible à taper en mode `TapeReponse`/`PremiereLettre`.

**Écriture** : les scripts écrivent `tracks.json` atomiquement (`data/scripts/tracks_io.py` : fichier temporaire, fsync, `os.replace`) — une écriture en place interrompue laissait un JSON tronqué qui empêchait le backend de démarrer. Le backend relit `tracks.json` à son démarrage seulement.
- `refrainStartMs` : optionnel, `null` par défaut. Deviné automatiquement à l'import (voir section 3, analyse de similarité audio) ou renseigné manuellement — point de départ (ms) où le host saute pour jouer le refrain **au reveal** (une fois que tout le monde a répondu), pas pendant la découverte du round qui reste toujours jouée depuis le début du fichier.

**Stockage** : `tracks.json` = source de vérité unique pour les métadonnées éditoriales, versionnable avec Git, chargé en mémoire par le backend au démarrage (`List<Track>` + LINQ pour le filtrage). Pas de base de données pour l'instant — largement suffisant pour ce volume, à réévaluer seulement si le catalogue dépasse les dizaines de milliers de morceaux ou si des écritures concurrentes deviennent nécessaires.

### `stats.json` — compteurs runtime, séparés de `tracks.json`

`playCount` (et tout autre compteur alimenté pendant une partie) vit dans un fichier séparé, `data/stats.json`, indexé par `id` de morceau :

```json
{
  "a1b2c3": { "playCount": 3 }
}
```

**Raison de la séparation** : le backend tourne en continu (section 2) et doit persister `playCount` sur disque pour survivre à ses redémarrages — il a donc forcément besoin d'écrire quelque part. Si ce compteur vivait dans `tracks.json`, le backend aurait besoin d'un accès en écriture sur ce fichier, ce qui entrerait en collision avec le script d'import CSV (section 3bis) qui réécrit `tracks.json` en entier — potentiellement à tout moment, puisque le backend est toujours actif. En séparant les deux fichiers, cette collision disparaît complètement : le script de curation de tags ne touche jamais à `stats.json`, et le backend ne touche jamais à `tracks.json` en écriture (d'ailleurs monté `:ro` dans le conteneur, voir section 2). Conséquence pratique : grâce à cette séparation totale, le script d'import CSV peut être relancé à tout moment, y compris pendant une partie en cours, sans aucun risque pour les stats runtime — le backend charge `tracks.json` uniquement au démarrage, donc une réédition n'a d'effet qu'au redémarrage suivant.

**Usage dans la sélection** (ajouté le 2026-08-25, retour utilisateur : le compteur s'incrémentait bien mais n'était lu nulle part, donc un même thème ressortait souvent avec les mêmes morceaux d'une partie à l'autre ; poids passé de linéaire à quadratique le 2026-09-13, jugé trop faible) : `RoundService.SelectionnerMorceaux` accepte un paramètre optionnel `Func<string, int> playCount` — quand fourni (c'est le cas dans `GameHub`, via `statsRepository.GetPlayCount`), le tirage n'est plus uniforme mais pondéré, poids `1/(playCount+1)²`. Un morceau jamais joué a donc beaucoup plus de chances de sortir qu'un morceau déjà joué plusieurs fois, sans jamais l'exclure totalement (pondération "douce", pas un anti-répétition strict). `RoundService` reste indépendant de `Blindify.Infrastructure` : il reçoit un délégué plutôt que `IStatsRepository` directement, cohérent avec le fait qu'il reçoit déjà le pool de morceaux en `IReadOnlyList<Track>` plutôt que `ITracksRepository`.

### `stats.json` v2 — statistiques de réponse (V2, socle des sections 12.2/12.3)

En plus de `PlayCount`, chaque entrée gagne deux dictionnaires, remplis en une seule écriture atomique à la fin de chaque round classique (`RoundTimerCoordinator`) ou question bonus (`BonusTimerCoordinator`), via `Blindify.Application.Stats.RoundStatsAggregator` + `IStatsRepository.EnregistrerResultatsRound` (toujours un **delta**, ajouté aux compteurs déjà accumulés) :

```json
{
  "0NJdtoQ3RX5ckBjJlNXhlP": {
    "PlayCount": 3,
    "Reponses": {
      "Qcm:Titre":         { "N": 12, "Correct": 7, "Absent": 2, "TempsCorrectCumulMs": 51000 },
      "TapeReponse:Annee":  { "N": 4,  "Correct": 2, "Absent": 0, "TempsCorrectCumulMs": 19000, "EcartCumul": 9 },
      "Bonus:Qcm:Auteur":  { "N": 3,  "Correct": 1, "Absent": 1, "TempsCorrectCumulMs": 6000 }
    },
    "Confusions": {
      "2AMysGXOe0zzZJMtH3Nizb": { "Presente": 4, "Choisi": 3 }
    }
  }
}
```

- Clé de `Reponses` : `"Mode:Cible"` (ex. `"Qcm:Titre"`), préfixée `"Bonus:"` pour la question bonus. `N` compte les **joueurs exposés au round** (répondants + absents via l'entrée synthétique posée par `TerminerParTimeout`, `RoundAnswer.EstAbsent`), pas les rounds. `EcartCumul` uniquement pour la cible Année (section 12.5).
- Clé de `Confusions` : `TrackId` d'un distracteur QCM. `Presente` = nombre de répondants à qui ce distracteur a été montré (mode Qcm uniquement) ; `Choisi` = nombre l'ayant sélectionné. Exclut la bonne réponse et toute option dont le texte a été modifié par une feinte (`RoundOption.EstFeinte` — mesurerait une confusion de texte, pas de morceau) ; un piège réel (`trapWith`, `RoundOption.EstPiege`) reste compté.
- `Round.Options`/`BonusRound.Options` (`List<RoundOption>`, `Blindify.Domain.Entities`) persistent les options QCM réellement présentées (TrackId, texte affiché pour la cible du round, `EstFeinte`, `EstPiege`) au moment de leur construction — plus jamais recalculées ensuite : corrige au passage un effet de bord où un joueur qui se reconnectait pouvait voir un tirage de feinte différent de celui vu par les autres (les feintes sont probabilistes).
- Ne tient pas compte d'un `ValidateAnswerManually` survenant après l'écriture des stats (limitation assumée — l'override manuel reste rare et la stats sert la curation, pas un compteur temps réel critique).
- Rétrocompatible : une entrée v1 (`PlayCount` seul) se lit avec `Reponses`/`Confusions` vides.
- Jamais lu par le moteur de jeu lui-même (`SelectionnerMorceaux` ne lit que `PlayCount`) — uniquement par le pipeline data (section 12.2/12.3, `data/scripts/report_difficulty.py`/`suggest_traps.py`).

### `flags.json` / `flags_resolutions.json` — signalement en direct (V2, section 12.4)

Même principe de séparation que `tracks.json`/`stats.json`, mais à deux fichiers du côté "runtime" cette fois : `data/flags.json` (liste, backend-writable, `Blindify.Infrastructure.Flags.FlagsRepository`, toujours via `AtomicJsonFile`) et `data/flags_resolutions.json` (dictionnaire, lecture seule, chargé une fois au démarrage comme `tracks.json`, écrit uniquement par `data/scripts/import_flag_resolutions.py`).

```json
// data/flags.json
[
  { "Id": "b3f1…", "TrackId": "0NJdtoQ3RX5ckBjJlNXhlP", "Raison": "MauvaiseVersion",
    "Commentaire": "version live", "Par": "admin", "GameCode": "K4PZ",
    "SerieTags": ["annees-1980"], "Cible": "Titre", "Mode": "Qcm",
    "Horodatage": "2026-10-03T21:14:07Z" }
]

// data/flags_resolutions.json
{ "b3f1…": { "Resolution": "corrige", "Date": "2026-10-05" } }
```

- Un signalement est **ouvert** tant que son `Id` n'apparaît pas dans `flags_resolutions.json`.
- `RaisonSignalementRules.EstBloquante(raison)` (`Blindify.Domain.Enums`) classe les 7 raisons en bloquantes (`PasSaPlace`, `MauvaiseVersion`, `AudioDefectueux`, `MetadonneesFausses`) ou non (`HorsTheme`, `RefrainMalPlace`, `Autre`) — table figée, jamais configurable.
- `IFlagsRepository.ObtenirTrackIdsBloquants()` croise les deux fichiers (bloquant + non résolu) ; `GameHub.ConfigurerPartie`/`RejouerPartie`/`StartBonusRound` pré-remplissent avec ce résultat le `dejaUtilises` déjà utilisé par `RoundService.SelectionnerMorceaux` pour éviter les doublons entre séries — pas de paramètre supplémentaire sur `SelectionnerMorceaux`, `dejaUtilises` EST déjà l'ensemble d'exclusion qu'elle accumule. Réglable par `GameConfig.ExclureMorceauxSignales` (défaut `true`).
- `GameHub.SignalerMorceau(SignalementRequestDto{TrackId, Raison, Commentaire?})` : host **ou** admin authentifié uniquement (`ResoudreSessionHostOuAdmin`, jamais les joueurs), vérifie que `TrackId` a bien été joué dans la session (recherche dans `SeriesList`, round classique ou bonus), déduplique **même morceau + même raison + même partie** (retourne alors l'entrée existante, `DejaSignale=true`). Répond `SignalementResultDto(FlagId, DejaSignale)`.
- Confirmation : la valeur de retour de `SignalerMorceau` (`dejaSignale`). L'ancien événement `MorceauSignale`, écouté par aucun client, a été retiré (audit 2026-11-10). `raison` doit être une valeur connue de l'énumération, `commentaire` est tronqué à 500 caractères.
- Réglages admin (Flutter) et panneau host : liste « Morceaux joués dans cette partie », construite côté client (pas un DTO serveur dédié) en accumulant `RoundEnded`/`BonusResult` au fil de la partie — jamais avant le reveal, l'admin est aussi un joueur.
- `docker-compose.yml` monte `flags.json` en `rw` et `flags_resolutions.json` en `ro`, avec le même avertissement opérationnel que `stats.json` (le fichier doit exister, même vide, avant le premier `docker compose up`).

### `presets.json` — configurations de partie enregistrées (refonte UI, lot 3)

`data/presets.json` (liste, écrite par le backend via `Blindify.Infrastructure.Presets.PresetsRepository`, même écriture `AtomicJsonFile` que `stats.json`/`flags.json`, jamais `tracks.json`). Une entrée par configuration nommée : `Nom`, `NombreSeries`, `NombreRoundsClassiques`, `DureeFenetreReponseMs`, `ThemesVivier`, `MusiqueContinue`, `DelaiEnchainementMs`, `AfficherEcart` — `MusiqueContinue`/`DelaiEnchainementMs` ne servent qu'à la page host (jamais transmis à `ConfigurerPartie`). Nom unique sans tenir compte de la casse (réenregistrer remplace), 40 caractères au plus. Lecture par le host ou un admin, écriture/suppression par le host seul (`ListerPresets`/`EnregistrerPreset`/`SupprimerPreset`). Monté fichier par fichier (`Data__PresetsPath=/data/presets.json`) : **le fichier doit exister sur le Pi (`echo '[]' > presets.json`) avant le `docker compose up`**, sinon Docker crée un dossier à la place. Gitignoré (état runtime).
- Pipeline : `export_flags_csv.py [--ouverts] [--raison R] [--ids-only]` → CSV ; `import_flag_resolutions.py CHEMIN.csv [--dry-run]` reporte la colonne `resolution` (`corrige`/`ignore`/`retire`) dans `flags_resolutions.json` uniquement (jamais `tracks.json` ni `flags.json`).

## 5. Modèle de données du jeu

| Entité | Champs clés |
|---|---|
| `GameSession` | id, état (Lobby / EnCours / Terminé), enPause, pauseDémarréeÀ, modeÉquipe (bool), liste de `Series`, joueurs, équipes |
| `Series` | index, liste de `Round` classiques, une `BonusRound` |
| `Player` | **playerId** (stable, généré côté client Flutter et persisté localement — pas le connectionId SignalR), connectionId (mutable, réassocié à chaque (re)connexion), nom, score, teamId (optionnel, si mode équipe), estConnecté (bool) |
| `Team` | id, nom, liste de joueurs, score = **moyenne** des scores de ses membres, arrondie (décision du 2026-12-12, auparavant la somme) |
| `Round` | référence morceau, mode (QCM / TapeReponse / PremiereLettre), débutRound, duréeEnPauseMs, réponses reçues (par joueur : timestamp, réponse, correcte, points) |
| `BonusRound` | référence morceau, 4 paliers de mise (issus de la config de la série), duréeEnPauseMs, mises par joueur, réponses par joueur |

## 6. Cycle de vie d'un round classique

*Le nombre de rounds classiques par série et la durée de la fenêtre de réponse sont des paramètres configurables au niveau de la série (voir section 10).*

1. **Lobby** — attente des joueurs.
2. **Lecture audio** — le host déclenche la lecture, le serveur horodate le début du round (`débutRound`).
3. **Réponses indépendantes** — chaque joueur répond à son propre rythme via `SubmitAnswer(payload)` (pas de verrouillage/buzzer exclusif). Un seul essai par joueur et par round. Le serveur calcule les points au moment de la réception. Une réponse vide est ignorée sans consommer l'essai, et toute réponse ou joker arrivant après la clôture du round (`Round.TermineA`, posé par la fin du chrono ou « Révéler maintenant ») est refusé — audit 2026-11-10 : un joueur qui rejoignait pendant le reveal pouvait encore répondre.
4. **Fin du round** — au bout d'une durée fixe, tout joueur **connecté** n'ayant pas répondu reçoit -5 points. Un joueur déconnecté n'est pas pénalisé, dès la coupure (`EstConnecte` tombe tout de suite, seul `PlayerDisconnected` attend le délai de grâce) — décision utilisateur du 2026-12-12 : une coupure réseau n'est pas une abstention. Son absence reste tracée à 0 point (stats, titres).
5. **Résultat + scores** — diffusion à tous les joueurs des scores mis à jour et de la réponse correcte.
6. Retour à l'étape 2 pour le round suivant, jusqu'à épuisement du pool de morceaux de la série.

### Formule de scoring (dégressif selon la vitesse)

```
tempsÉcoulé = (maintenant - débutRound) - duréeEnPauseMs
pointsEnJeu(t) = max(min, max - (tempsÉcoulé / duréeFenêtre) × (max - min))
```

- Réponse juste → le joueur gagne `pointsEnJeu` au moment de sa réponse.
- Réponse fausse → le joueur perd `pointsEnJeu × 0.5` (pénalité réduite par rapport au gain, pour inciter à toujours tenter une réponse plutôt qu'à s'abstenir par prudence — voir note ci-dessous).
- Pas de réponse dans le temps imparti → -5 points fixes.
- `duréeEnPauseMs` neutralise le temps où la partie était en pause, pour ne pas pénaliser injustement.

**Pourquoi une pénalité asymétrique (×0.5) plutôt que symétrique** : ne pas répondre du tout coûte déjà une pénalité fixe (étape 4), donc l'abstention n'est jamais "gratuite" — la question est seulement de savoir à partir de quel niveau de certitude tenter sa chance devient rentable. Avec une pénalité égale au gain (×1), deviner sur un QCM à 4 options sans aucun indice donne une espérance de `-0.5 × pointsEnJeu`, pire qu'une abstention trop dissuasive, donc un joueur hésitant aurait mathématiquement intérêt à ne jamais répondre — à l'encontre de l'esprit "tout le monde participe". Avec ×0.5, ce même guess à l'aveugle reste à espérance négative (`-0.125 × pointsEnJeu`, ce n'est pas un moyen de "rentabiliser le hasard pur"), mais dès que le joueur a éliminé ne serait-ce qu'une option parmi les 4 (3 candidats restants), l'espérance devient nulle, et à 2 candidats restants elle devient nettement positive (`+0.25 × pointsEnJeu`). Le rôle du ×0.5 est donc d'inciter à répondre dès qu'on a un minimum d'indice, pas de rendre le pur hasard profitable, tout en gardant un vrai coût à l'erreur.

**Pénalité d'absence** : `-5` fixe par défaut. Brièvement passée à `-2` en V2, avec un garde-fou dans `ConfigurerPartie` qui refusait toute valeur plus sévère que l'espérance d'un clic au hasard sur un QCM à 4 options (`-0.125 × pointsEnJeu`, soit -2.5 quand pointsEnJeu ≈ PointsMin = 20). Retour utilisateur (2026-09-27) : -2 « ne fait pas pro ». Remise à `-5` et garde-fou supprimé : on assume qu'en fin de fenêtre, un clic au hasard soit légèrement plus rentable que l'abstention, ce qui reste cohérent avec l'objectif « tout le monde tente une réponse ».

### Cible de la question (titre, auteur, film ou année)

Chaque round tire une **cible** — `Titre`, `Auteur` ou `Année` (V2) — annoncée au joueur ("trouve le titre" / "trouve l'artiste" / "trouve l'année"). Ajouté suite à un retour de playtest : sans cible explicite, un morceau à plusieurs auteurs (ex. featurings) rendait le mode `TapeReponse` quasi injouable (fallait taper la liste complète) et le mode `PremiereLettre` ambigu (première lettre de quoi ?).

**Tirage pondéré (V2, section 12.5)** — `RoundService.ChoisirCible`, partagée avec la question bonus : tirage pondéré (`GameConfig.PoidsCibleTitre`/`PoidsCibleAuteur`/`PoidsCibleAnnee`, 40/40/20 par défaut) parmi les cibles éligibles pour ce morceau et ce mode. `Titre` reste exclu au-delà de 35 caractères (`TitreVariantes.EstEligibleCommeCible`) ; `Titre`/`Auteur` sont exclus en mode `PremiereLettre` si leur premier caractère normalisé n'est pas une lettre (ex. "50 Cent") ; `Année` n'est éligible que si `Track.Year` est renseigné. **`Année` + Mode `PremiereLettre`** n'a pas de sens (pas de "première lettre" d'un nombre) : quand cette combinaison sort du tirage, `DemarrerRound`/`CreerBonusRound` basculent le mode vers `TapeReponse` après coup, plutôt que d'exclure `Année` du tirage lui-même.

**Quota de questions Année (2026-10-25)** — retour utilisateur : avec le seul tirage pondéré, l'Année tombait ~2 fois par série de 10 rounds en moyenne, 3 fois ou plus dans près d'une série sur trois. `GameConfig.QuestionsAnneeParSerie` (global, 1 par défaut) fixe le nombre **exact** de questions Année par série, **question bonus comprise** (le bonus est un créneau de la série comme les autres). Tirage séquentiel (`Rounds.QuotaQuestionsAnnee`) : à chaque créneau éligible (année connue, morceau non `disney`), probabilité = questions manquantes / créneaux éligibles restants — position uniforme dans la série, le dernier créneau éligible la force. Hors de ce créneau, l'Année est exclue et le tirage se fait entre Titre/Auteur (40/40). Le morceau du bonus n'étant connu qu'à `StartBonusRound`, il est compté éligible d'avance (sauf série purement Disney) : s'il s'avère sans année ou Disney, la série n'a pas de question Année plutôt que d'en forcer une. Une série Disney n'en a jamais (cible toujours `Film` = titre du film). `null` = ancien tirage pondéré avec `PoidsCibleAnnee`, `0` = jamais d'Année.

**Exception — morceaux tagués `"disney"`** : la cible est **toujours forcée à `Film`**, jamais tirée au hasard. Ni le titre réel de la chanson ni l'artiste crédité (souvent la voix/l'acteur, ex. "Jason Weaver, Rowan Atkinson, Laura Williams") ne sont des questions jouables pour ce type de contenu — la question naturelle est le film dont est tiré le morceau. Le nom du film est déduit de `Track.Album` (nettoyé des suffixes de bande originale courants côté Spotify — "(Original Motion Picture Soundtrack)", "X Original Soundtrack (French Version)", etc. — voir `FilmNameResolver`), avec priorité à une mention explicite dans le titre lui-même quand elle existe (ex. `"Il vit en toi - Extrait de \"Le roi lion 2\""` → "Le roi lion 2") — plus fiable qu'un album de compilation qui ne nomme aucun film. Cette même règle s'applique à la question bonus (`BonusRoundService.CreerBonusRound`) : un morceau "disney" tiré en bonus demande aussi le film.

**Tags œuvre : `disney` et `film-serie` (2026-10-28)** — `film-serie` (génériques de séries, dessins animés, chansons et thèmes de films hors Disney) reprend le fonctionnement de `disney`, centralisé dans `Rounds.TagsOeuvre` : cible `Film` (question « Quel film ou série ? »), réponse = `Track.Oeuvre` (champ quasi obligatoire ici, section 4), distracteurs QCM tirés **uniquement parmi les morceaux du même tag œuvre** (un Disney au milieu de séries télé serait éliminé d'office), exclusion des thèmes qui ne le demandent pas, jamais de question Année. Un morceau importé pour ce thème ne porte **que** `film-serie` — ni décennie ni genre. Seule différence avec `disney` : un morceau **double**, qui porte `film-serie` **et** d'autres tags (titres déjà au catalogue aussi connus que leur film — Eye of the Tiger, Stayin' Alive, I Will Always Love You…), garde un comportement dépendant du thème de la série : cible `Film` dans une série qui demande `film-serie`, morceau classique (Titre/Auteur/Année) partout ailleurs, y compris en thème aléatoire. Il n'entre dans un autre thème que par un de ses autres **tags**, jamais par ses seuls genres Spotify. Un morceau `film-serie` seul, lui, reste `Film` même en thème aléatoire, comme `disney`.

- **QCM** : les options affichent uniquement le champ correspondant à la cible (titre, un seul auteur, ou film par option), jamais plusieurs champs concaténés.
- **TapeReponse / PremiereLettre**, cible `Auteur` : le champ `artist` peut lister plusieurs noms séparés par des virgules (ex. `"David Guetta, Tones And I, Teddy Swims"`) — **n'importe lequel** des auteurs listés est accepté comme réponse correcte, pas besoin de tous les citer.
- La cible n'affecte jamais la validation en mode QCM (toujours par sélection d'ID). En revanche elle affecte bien l'écran de révélation : `RoundEnded`/`BonusResult` transportent la cible du round et le film déduit, et l'écran met en avant le film comme réponse quand `cible == Film` (le vrai titre/artiste restent affichés en dessous, à titre de trivia) — pour les cibles Titre/Auteur, le titre et l'artiste complets restent affichés normalement.

### Génération des QCM

- Par défaut : 3 distracteurs tirés dans le même pool genre/tag que le morceau à deviner, en trois replis successifs si le pool se révèle insuffisant.
- **Palier 1 — ancre unique (`QcmGenerator.ChoisirMeilleureAncre`)** : parmi les genres/tags *significatifs* du morceau correct (fréquence ≤ 8 % **du pool de distracteurs** — le catalogue filtré par le thème de la série, pas le catalogue entier : en série thématique, la plupart des genres dépassent donc ce seuil et le repli « année proche » prend le relais — un genre trop répandu comme "pop" ou une décennie ne suffit pas à lui seul à garantir une cohérence stylistique, seuil relatif plutôt qu'une liste de noms en dur), on choisit celui qui a le plus de candidats éligibles dans le pool, puis **tous** les distracteurs de ce palier doivent partager **cette même ancre**. **Correction (retour utilisateur)** : valider chaque distracteur indépendamment ("partage au moins un tag avec le bon morceau") permettait à un morceau tagué à la fois `pop` et `variete-francaise` de ramener un distracteur anglais via `pop` **et** un distracteur français via `variete-francaise`, sans que les deux distracteurs aient quoi que ce soit en commun entre eux (ex. Fall Out Boy / Patrick Sébastien / Avicii dans le même QCM). Une ancre unique partagée par l'ensemble du groupe évite ça.
- **Barrière francophone** : en plus de l'ancre, tout candidat doit avoir le même statut `variete-francaise` (présent ou absent) que le morceau correct — une ancre générique comme `pop` reste sinon partagée par des morceaux français et anglais à la fois. Retour utilisateur : des titres français apparaissaient comme distracteurs d'un morceau anglais. Cette barrière s'applique aussi au palier 2 ci-dessous.
- **Palier 2 — repli année proche** : si le palier 1 ne suffit pas (aucune ancre significative, ou trop peu de candidats) et que le morceau correct a une année connue, on complète avec les morceaux dont l'année est la plus proche (écart minimal, égalité départagée au hasard) — pas un bucket "même décennie" strict, pour éviter que deux morceaux à un an d'écart (1999/2001) tombent dans des décennies différentes.
- **Palier 3 — pool global** : si toujours insuffisant (thème trop niche, ou série mal configurée), on complète avec des morceaux tirés de tout `tracks.json`, même hors thème et sans contrainte de langue — garantit toujours 4 options valides plutôt qu'un crash ou un round bloqué. Le QCM est alors un peu plus facile dans ce cas limite, ce qui est préférable à l'absence de round.

Trois niveaux de piège indépendants, chacun avec sa propre probabilité (`GameConfig`), pour ne pas que ça tombe trop souvent sur plusieurs parties :

| Niveau | Source du leurre | Cliquer dessus | Config |
|---|---|---|---|
| Piège réel | Un autre vrai morceau du catalogue (`trapWith`) | Compte comme ce morceau réel | `ProbabiliteQcmPiege` (5 % par défaut) |
| Feinte champ croisé | Le champ opposé du morceau correct lui-même (ex. cible Auteur -> affiche son propre titre) | Mauvaise réponse normale contre le distracteur tiré au sort | `ProbabiliteQcmFeinteChamp` (10 % par défaut) |
| Feinte texte inventé | Un texte écrit à la main (`trapTextArtist`), sans rapport avec un morceau réel (ex. Bastille - Pompéi -> "Baptiste") | Mauvaise réponse normale contre le distracteur tiré au sort | `ProbabiliteQcmFeinteTexteArtiste` (5 % par défaut, cible Auteur uniquement) |

Dans les deux cas de feinte, le `TrackId` du distracteur affiché ne change jamais — seul le texte affiché (titre ou artiste) est substitué, le scoring reste celui du distracteur réellement tiré.

### Cible Année (V2, section 12.5)

Pas de morceaux à deviner (contrairement aux autres cibles) : le joueur doit trouver ou approcher l'année de sortie (`Track.Year`).

- **Mode QCM** (`AnneeQcmGenerator`) : 4 années triées, position de la bonne réponse tirée uniformément (0 à 3) puis les distracteurs générés en dessous/au-dessus en conséquence — sans ce tirage de position en amont, la bonne réponse tombe trop souvent au milieu et les joueurs l'apprennent. Écart d'au moins 2 ans entre options consécutives (calculé avec une réserve de budget à chaque option pour ne jamais produire un écart de 1 an en fin de séquence), jamais plus de 10 ans de l'année correcte, jamais dans le futur. La réponse soumise est le texte de l'année choisie (pas un `TrackId`) — comparaison stricte, comme pour toute autre cible en QCM.
- **Mode saisie** (TapeReponse — jamais PremiereLettre, voir ci-dessus) : score dégressif par proximité plutôt que juste/faux, `ScoringService.PointsAnneeApproximative` :

```
écart = |réponse − année|
écart = 0                    → +pointsEnJeu
1 ≤ écart ≤ ToleranceAnnee     → +round(pointsEnJeu × (1 − écart / (ToleranceAnnee + 1)))
écart > ToleranceAnnee       → −round(pointsEnJeu × PenaliteAnneeMaxRatio × min(1, (écart − ToleranceAnnee) / EcartAnneePenaliteMax))
```

  `SeriesConfig.ToleranceAnnee` (3 par défaut), `EcartAnneePenaliteMax` (12) et `PenaliteAnneeMaxRatio` (1.0). Retour utilisateur (2026-09-27) : au-delà de la tolérance, la pénalité était fixe (celle d'une mauvaise réponse classique), si bien qu'une réponse à 4 ans et une à 20 ans coûtaient pareil. Elle grandit désormais avec l'écart et plafonne à −100 % de pointsEnJeu à 15 ans d'écart. Exemple, réponse attendue 2000, pointsEnJeu = 100 : 1998 → +50, 1995 → −17, 1990 → −58, 1985 et avant → −100. Le QCM Année reste juste/faux (choix utilisateur), la question bonus reste tout ou rien. Une saisie non numérique est traitée comme une mauvaise réponse classique (pas d'écart calculable). `RoundAnswer.EcartAnnee`/`BonusAnswer.EcartAnnee` retiennent l'écart pour les statistiques de réponse (section 12.1) et le reveal (`RoundEnded`/`BonusResult` gagnent un champ `EcartAnnee` par joueur).
- **Question bonus** : pas de dégressivité — la mise est gagnée en entier si `écart ≤ SeriesConfig.ToleranceAnneeBonus` (1 par défaut), perdue en entier sinon (mode QCM : comparaison stricte du texte de l'année).
- **Reveal** : `RoundEndedDto`/`BonusResultDto` gagnent un champ `Annee` (nullable, `Track.Year` tel quel) — sans lui, le host/l'écran public n'auraient aucun moyen de savoir quelle était la bonne année (jamais transmise avant le reveal).
- Pré-requis catalogue : les années de réédition faussent la cible Année — lancer `audit_reissue_years.py`/`apply_reissue_years.py` (section 3bis) sur le catalogue avant de l'activer en partie réelle.

### Joker (V2, section 12.7)

Un joker par joueur et par partie complète (rendu par `RejouerPartie`, un joker par joueur même en mode
équipes). Utilisable uniquement pendant la phase de réponse d'un round classique, tant que le joueur n'a pas
répondu et que la partie n'est pas en pause — jamais en question bonus. Aucune pénalité en points, le chrono
continue. Réduit le champ des possibles, ne donne jamais directement la réponse.

Effet selon le mode/la cible du round (`JokerService.CalculerIndice`, `Blindify.Application`) :

| Mode | Cible | Effet |
|---|---|---|
| Qcm | toutes (dont Année) | 50/50 : deux des trois mauvaises options retirées au hasard, jamais la bonne |
| PremiereLettre | Titre / Auteur | Il ne reste que 4 tuiles (dont la bonne) sur les 26 |
| TapeReponse | Titre / Auteur | Pochette floutée côté serveur + structure du texte (lettres masquées, espaces/ponctuation/chiffres préservés) |
| TapeReponse | Film | Structure du texte seule |
| TapeReponse | Annee | La décennie de sortie est révélée |

Contrat (`GameHub.UtiliserJoker(roundId)`, joueurs uniquement) : vérifie round classique courant, pas de
réponse déjà donnée, joker disponible, partie non en pause (toute la validation vit dans
`RoundService.UtiliserJoker`, qui retourne `null` sur toute condition invalide — `GameHub` traduit `null` en
`HubException`, même philosophie que `SoumettreReponse`). Renvoie à l'appelant seul un `JokerIndiceDto
{ OptionsRetirees?, TuilesRestantes?, Structure?, Decennie?, CoverUrl? }`. Diffuse à tout le groupe
l'événement `JokerUtilise{ PlayerId }`, qui ne révèle rien (ni l'effet ni la cible). L'indice calculé est
persisté sur `Round.JokerIndicesParJoueur` (borné à la durée de vie du round) : une reconnexion pendant ce
round rejoue exactement le même indice plutôt qu'un nouveau tirage — `JoinGameResultDto`/
`EtatCourantConnexionDto` portent `JokerDisponible` (bool, par partie), et `RoundStartedForPlayersDto` porte
l'indice déjà obtenu pour le round en cours.

Pochette floutée : `GET /api/joker/cover/{jeton}` (`SixLabors.ImageSharp`, flou gaussien serveur, rayon 40),
jeton à usage unique émis par `IJokerCoverTokenStore` et lié au morceau du round — `/files` reste réservé au
host, l'audio et les pochettes en clair ne transitent jamais vers les joueurs avant le reveal.

Domaine et stats : `Player.JokerUtilise` (remis à `false` par `RejouerPartie`), `RoundAnswer.AvecJoker` — les
réponses avec joker sont exclues de `Reponses`/`Confusions` dans `stats.json` (section 4), pour ne pas fausser
la mesure de difficulté réelle du morceau.

Flutter : bouton libellé « Joker » (`JokerButton`) à côté du timer, contour moutarde si disponible,
« Joker utilisé » grisé/barré ensuite, masqué en bonus et une fois répondu. Premier appui → « Confirmer ? »
(3 s), second appui → effet sur place, pas de boîte de dialogue. Un refus serveur ou un échec réseau est
affiché en bandeau sur l'écran de réponse. Le lobby explique où le trouver et ce qu'il fait. (Retour
utilisateur 2026-09-27 : l'ancien geste — icône seule, appui long ~1,1 s en pratique — n'était jamais découvert.)

## 7. Question bonus (fin de série)

Mécanique en deux phases, mise choisie **à l'aveugle** avant de découvrir la question. *La durée de la phase mise et celle de la phase question sont configurables (voir section 10).*

1. **Phase mise** — le serveur annonce les 4 paliers de la série courante (safe / moyen / moyen+ / risqué, définis dans une table de config par série, croissants jusqu'à 3000 pts en fin de partie). Chaque joueur choisit un palier via `SelectStake(index)`. Délai limite (~15s) : pas de choix → palier "safe" appliqué par défaut. Côté app (review fonctionnelle 2026-12-12) : un premier appui sélectionne un palier, un second le confirme ; un palier sélectionné mais pas confirmé est envoyé d'office 1 s avant la fin plutôt que de retomber sur « safe ». Noms affichés, identiques TV et téléphone : Prudent / Confiant / Audacieux / Kamikaze (l'ancien « Tout ou rien » laissait croire qu'on misait tout son score).
2. **Phase question** — une fois tous les choix reçus (ou le délai passé), le morceau est révélé et un timer fixe démarre, **sans dégressivité**. Le morceau est joué **ralenti** par défaut pour complexifier la tâche (`playbackRate` réduit côté lecteur audio du host, ex. 0.8) — paramètre `ralentissementBonusActivé` (bool) désactivable, avec un facteur configurable. Un seul essai par joueur. Pas de réponse dans le temps imparti → traité comme une réponse fausse (perte de la mise).
3. **Résultat** — réponse juste : `+mise` ; réponse fausse ou absence de réponse : `-mise`. Exception (2026-12-12) : un joueur déconnecté à la fin de la question garde sa mise (ni gagnée ni perdue), comme un joueur parti.
4. **Tableau général** — affiché automatiquement par la page host (`host/main.js:seriesAvecClassementAuto`, refonte UI lot 3, règle utilisateur du 2026-09-27) : **moins de 7 séries → une fois, après la série médiane** (`⌈nombreDeSéries / 2⌉`) ; **7 séries ou plus → deux fois, après le tiers et les deux tiers** (`round(S/3)`, `round(2S/3)`). Jamais après la dernière série (l'écran de fin montre déjà les scores). Déclenché ~3 s après le résultat de la question bonus via `ShowLeaderboard()` — donc sur la TV **et** les téléphones, les deux seuls moments où un téléphone voit le classement avec l'affichage manuel du host (touche L) — et refermé à l'annonce de la série suivante (qui attend 10 s de plus). En dehors de ces moments, le téléphone ne montre que le score du joueur et, si `GameConfig.AfficherEcart`, l'écart avec le joueur (ou l'équipe) juste devant, sans nom ni place ; le premier voit « En tête ».

**Enchaînement côté host (`host/`)** — comportement de la page web, pas une règle du contrat serveur : une fois la série classique **courante** épuisée, le host déclenche automatiquement `StartBonusRound()` (au lieu d'attendre une intervention) pour la question bonus de **cette** série. Après réception de `BonusResult`, deux cas : s'il reste une série suivante dans la partie, le host affiche un compte à rebours puis enchaîne automatiquement sur son premier round (`NextRound()` + `StartRound()`, bouton "Série suivante maintenant" disponible pour ne pas attendre) ; sinon (dernière série), le host affiche un compte à rebours et déclenche automatiquement `EndGame()` (bouton "Terminer maintenant"). Le host garde la main pour interrompre cet enchaînement (pause, tableau général) à tout moment.

Table de config des paliers par série — `SeriesConfig.PaliersDeMise` est calculé côté serveur par
`SeriesPlanner.PaliersPourSerie(indexSerie, GameConfig.FacteurProgressionPaliers, GameConfig.PaliersMiseBase)` à chaque
`ConfigurerPartie` (jamais fourni par le client, voir section 11). Progression géométrique à partir des
paliers de base `GameConfig.PaliersMiseBase` (défaut `[10, 20, 30, 50]`, configurable depuis l'audit
2026-11-10 — exactement 4 valeurs strictement positives), `facteur = FacteurProgressionPaliers ^ indexSerie`.

**V2 — ratio constant plutôt qu'une cible fixe à 3000 pts** : la version précédente calculait la raison
géométrique pour atteindre exactement 3000 pts à la *dernière* série de la partie, donc la progression
dépendait du nombre de séries choisi — avec seulement 2 séries, ça donnait un premier bonus à 100 pts max
et un second à 3000 pts, un saut jugé trop brusque (retour utilisateur). `FacteurProgressionPaliers`
(défaut `1.6`) est désormais une constante de `GameConfig`, indépendante du nombre de séries. Exemple avec
le défaut 1.6 :

```
Série 1  (index 0) : [10, 20, 30, 50]
Série 2  (index 1) : [16, 32, 48, 80]
Série 5  (index 4) : [66, 131, 197, 328]
Série 10 (index 9) : [687, 1374, 2062, 3436]
```

### Mode "course" (retour utilisateur)

Variante réservée au mode Qcm de la question bonus (tiré aléatoirement parmi Qcm/TapeReponse/PremiereLettre, voir plus haut) : probabilité configurable `GameConfig.ProbabiliteBonusCourse` (50 % par défaut) qu'un round Qcm devienne une "course" (`BonusRound.EstCourse`), jamais appliquée aux deux autres modes — répondre à voix haute ou par écrit n'a pas de sens pour départager qui a "buzzé" en premier, alors que les options Qcm restent le même clic qu'un round normal, seul l'ordre d'arrivée compte côté serveur.

- Le **premier joueur à répondre** — juste ou faux — décide seul du sort de sa mise (`+mise` si correct, `-mise` sinon). La phase question se termine alors immédiatement pour tout le monde (pas d'attente du timer complet).
- Tant qu'aucune réponse n'est enregistrée, les autres joueurs ayant misé ne sont **ni gagnants ni perdants** : leur mise leur reste acquise (pas de perte), et ils n'apparaissent pas dans `BonusResult.resultats`. Toute réponse reçue après la première est silencieusement ignorée côté serveur.
- Si **personne** ne répond avant l'expiration du timer, comportement inchangé : tout le monde perd sa mise.
- Révélé aux clients seulement dans `BonusQuestionStarted` (champ `estCourse`) — jamais pendant la phase de mise à l'aveugle (`BonusStakeOptions`), pour ne pas influencer le choix du palier avant même de savoir que ce sera un Qcm.

## 8. Mode équipes (optionnel)

Activable via `modeÉquipe` sur `GameSession`. Chaque joueur est rattaché à une `Team` (`teamId`), formées au moment du lobby. **Les équipes sont figées une fois la partie lancée** (choix utilisateur, audit 2026-11-10) : `JoinTeam` est refusé hors lobby pour un joueur qui a déjà une équipe — changer d'équipe en cours de partie emportait les points du joueur vers l'autre équipe (vrai avec la somme d'origine comme avec la moyenne actuelle). Un joueur arrivé en cours de partie sans équipe peut encore en choisir une.

**Équipe d'office (review fonctionnelle 2026-12-12)** : un nouveau joueur est placé à son arrivée dans l'équipe qui compte le moins de joueurs (hors joueurs partis) — `PlayerTeamChanged` est diffusé aux autres clients. Il peut en changer au lobby (`JoinTeam`). Auparavant un joueur qui oubliait de choisir marquait des points qui ne comptaient pour aucune équipe.

- Chaque joueur continue de répondre individuellement (même mécanique de round : réponses indépendantes, un seul essai par joueur et par round), et son score individuel compte dans celui de son **équipe** (voir ci-dessous) ; c'est le classement par équipe qui désigne le vainqueur.
- **Score d'équipe = moyenne des scores de ses membres** (arrondie, membres partis inclus — leurs points ont été marqués pour l'équipe ; 0 pour une équipe vide). Décision utilisateur du 2026-12-12 : la somme avantageait mécaniquement l'équipe la plus nombreuse. Conséquence : dans une équipe de 4, un point marqué par un joueur ne vaut qu'un quart de point pour l'équipe.
- Pour la question bonus, chaque joueur choisit toujours sa propre mise et répond individuellement — le gain ou la perte s'applique au score d'équipe. Ça garde le côté "tout le monde participe" plutôt que de désigner un seul joueur par équipe pour la mise.
- `ScoreUpdate` et le tableau général affichent alors le classement par équipe (avec, en détail si besoin, la contribution de chaque membre).
- Les égalités entre équipes suivent la même règle que pour les joueurs individuels (acceptées, pas de départage).

## 9. Pause de partie

- Le host peut mettre la partie en pause à tout moment (`PauseGame()` / `ResumeGame()`), y compris pendant un round classique ou une question bonus.
- Diffusion à tous les clients : les apps joueurs désactivent la saisie, le host met en pause l'audio nativement (balise `<audio>` du navigateur).
- La reprise se fait **là où la lecture s'était arrêtée** (position audio conservée côté host, pas de redémarrage du morceau).
- `duréeEnPauseMs` est incrémenté sur la durée de la pause, pour neutraliser son effet dans le calcul des points (voir formule section 6).
- Filet de sécurité serveur : toute soumission (`SubmitAnswer` / `SelectStake` / `SubmitBonusAnswer` / `UtiliserJoker`) reçue pendant `enPause = true` est rejetée, et `StartRound`/`StartBonusRound` sont refusés en pause (audit 2026-11-10 : un round lancé en pause recevait en plus du temps la pause écoulée avant son démarrage). Côté host, les minuteurs d'enchaînement (annonce de série, intro du mode course, classement automatique) sont suspendus pendant la pause, et seule la musique qui jouait reprend.
- L'état de pause est renvoyé dans `JoinGame`/`EtatCourant` (`enPause`) même entre deux rounds : un téléphone reconnecté après une reprise ne reste plus bloqué « en pause ».

## 10. Contrat SignalR (`GameHub`)

### Méthodes déclenchées par le host

| Méthode | Effet |
|---|---|
| `CreateGame({ modeEquipe, nomsEquipes? })` | Crée le lobby (code, `hostSecret`) — volontairement minimal depuis le retour utilisateur du 2026-08-24 (voir juste en dessous), ne configure aucune série. `nomsÉquipes` : une `Team` créée par nom fourni, uniquement si `modeÉquipe` actif (ignoré sinon). Retourne les équipes créées (id + nom) et un `hostSecret` opaque (voir `RejoinAsHost`) |
| `ConfigurerPartie(séries)` | Configure (ou reconfigure entièrement) le blindtest — sélectionne le pool de morceaux pour chaque série demandée. Séparé de `CreateGame` depuis le retour utilisateur du 2026-08-24 : auparavant, la configuration complète devait être soumise AVANT que le lobby n'existe, donc toute erreur de config forçait à recréer toute la partie — les joueurs devaient alors quitter et rouvrir l'app Flutter faute d'un moyen de rejoindre une nouvelle partie sans redémarrage complet. Rappelable autant de fois que nécessaire tant que la partie est encore `Lobby` (refusé sinon) ; chaque appel remplace entièrement la configuration précédente. `StartRound`/`StartBonusRound`/`AnnoncerSerieCourante` refusent tant qu'aucune série n'a été configurée |
| `RejoinAsHost(code, hostSecret)` | Resynchronise le host après un refresh/crash de l'onglet ou une reconnexion SignalR : renvoie un `HostStateSnapshotDto` complet (audit 2026-11-10) — `phase` (`Lobby`, `AvantSerie`, `Round`, `RoundTermine`, `RoundPret`, `BonusMise`, `BonusQuestion`, `BonusTermine`, `Termine`), roster, équipes, scores, série/round courants, thèmes par série, et selon la phase le `RoundStarted`/`RoundEnded`/`BonusStakeOptions`/`BonusQuestionStarted`/`BonusResult`/`GameEnded` correspondant, avec `positionAudioMs`, `tempsEcouleMs` et les joueurs ayant déjà répondu. La page host rejoue ces DTO dans ses handlers habituels et reprend l'écran, l'audio et le chrono là où ils en étaient (`main.js:appliquerSnapshot`). Auparavant, seul le dernier morceau classique était renvoyé : la page retombait sur le lobby, sans joueurs, et relançait le mauvais audio pendant un bonus. `hostSecret` — généré à `CreateGame`, distinct du code de partie (public, connu de tous les joueurs) — est exigé pour empêcher n'importe quel client du réseau local connaissant seulement le code de usurper le rôle host (pause, override, fin de partie) |
| `AnnoncerSerieCourante()` | Diffuse l'annonce de la série en cours (`SerieAnnoncee`, index + tags) à tous les clients (host, écran public, joueurs) — appelé par le host au même moment où il affichait déjà cet écran localement, avant le premier round de chaque série (y compris la première) |
| `StartRound()` | Démarre un round classique, horodate `débutRound`. Refusé en pause et après la fin de partie ; ignoré si le round courant a déjà été lancé (en cours ou terminé — audit 2026-11-10 : relancer un round terminé retirait cible et options et comptait le round deux fois dans les stats) |
| `StartBonusRound()` | Démarre la phase de mise d'une question bonus. Refusé en pause, après la fin de partie et tant qu'un round classique est en cours |
| `ShowLeaderboard()` | Déclenche l'affichage du tableau général (TV + téléphones) — manuel (touche L) ou automatique par la page host, voir section 7 |
| `ListerPresets()` *(host ou admin)* / `EnregistrerPreset(preset)` / `SupprimerPreset(nom)` *(host)* | (lot 3) Configurations de partie enregistrées dans `data/presets.json` (voir section 4) — les trois renvoient la liste à jour |
| `EnvoyerCommandeHost(commande)` *(host ou admin)* | (lot 3) Télécommande : relaie `suivant` ou `reecouter` à la page host (événement `CommandeHost`), qui l'exécute comme Espace / R — l'orchestration (annonce de série, enchaînements, audio) reste dans la page host. Refusé si la page host n'est pas connectée |
| `PublierEtatRegie(etat)` *(host)* | (lot 3) Publie à chaque changement le libellé et la disponibilité de l'action suivante, mémorisés en session et relayés aux admins (`EtatRegie`) |
| `PauseGame()` / `ResumeGame()` | Gèle/reprend la partie en cours |
| `ValidateAnswerManually({ playerId, estCorrecte, roundId? })` | Override manuel pour les réponses texte ambiguës. Refusé pour un joueur absent (rien à juger). `roundId` (review 2026-12-12) : round révélé visé (`RoundEnded.roundId`), pour corriger le bon round même si l'enchaînement automatique a déjà lancé le suivant — cherché dans toutes les séries (dernier round d'une série encore affiché quand la suivante est annoncée), corrigé avec la config de sa série ; sans lui, le round courant. Le joueur concerné reçoit `ReponseCorrigee` ; `ScoreUpdate` n'est rediffusé que hors phase de réponse (sinon il partirait au reveal suivant). Le host suspend son enchaînement automatique dès la première correction. En cible Année, « faux » n'est jamais plus clément que l'échelle de proximité déjà appliquée |
| `NextRound()` | Passe au round suivant, ou à la série suivante après la question bonus. Refusé pendant un round ou une question bonus en cours, et refusé au-delà du dernier round tant que la question bonus de la série n'a pas été jouée (audit 2026-11-10 : il pouvait changer le round sous le chrono, ou sauter la question bonus après un rechargement du host) |
| `RevelerMaintenant()` | (2026-09-27) Termine le round classique courant avant la fin du chrono — refusé tant qu'un joueur connecté n'a pas répondu, en pause ou hors round. Mêmes effets qu'une fin naturelle (absents pénalisés, `RoundEnded` + `ScoreUpdate`), diffusés une seule fois même si le chrono expire au même instant (`RoundTimerCoordinator.TerminerMaintenantAsync`). Bouton « Révéler maintenant » (Espace) du panneau host. Depuis la review fonctionnelle du 2026-12-12, le host l'appelle aussi **automatiquement** 1,5 s après que le dernier joueur connecté a répondu (sauf pause) ; un joueur en délai de grâce de déconnexion (`EstConnecte` déjà faux) ne compte plus comme attendu. |
| `EndGame()` | Termine la partie |
| `RejouerPartie()` | Uniquement si la partie est `Terminée` : relance une nouvelle manche avec le même code et les mêmes joueurs — mêmes nombres de séries/rounds qu'à la création, mais thèmes retirés au sort dans le vivier choisi à la configuration (`GameSession.ThemesVivier` : thèmes votés ou cochés — review 2026-12-12, la partie rejouée reprenait sinon exactement les mêmes thèmes) et modes de round re-tirés, nouvelle sélection de morceaux, scores remis à zéro, session repassée en `Lobby`. Évite aux joueurs de retaper le code entre deux manches. |
| `FermerSalon()` | (2026-09-27) Pendant de `RejouerPartie` : ferme définitivement le salon (dans n'importe quel état), diffuse `SalonFerme` aux joueurs, dissocie toutes les connexions et retire la session du store. Le host enchaîne sur `CreateGame` pour obtenir un **nouveau code** — utile quand une partie du groupe arrête de jouer. Un rejoin avec l'ancien code répond ensuite « Partie introuvable ». |
| `OuvrirVoteThemes({votesParJoueur, nombreRoundsMin})` | (2026-10-17) Lobby uniquement : ouvre (ou rouvre) le vote des thèmes par les joueurs. Thèmes proposés = tags du catalogue ayant au moins `nombreRoundsMin` morceaux. Une réouverture garde les votes encore valides. Diffuse `VoteThemesOuvert` puis `VotesThemesMisAJour` |
| `ConfigurerPartie(…, utiliserVotes)` | (2026-10-17) Avec `utiliserVotes: true`, `themesVivier` est ignoré : les thèmes joués sont tirés parmi les thèmes votés (`SeriesPlanner.ChoisirThemesDepuisVotes`). Autant de séries que de thèmes votés → tous joués ; moins → tirage qui couvre d'abord le plus de votants possible (au moins un thème par joueur quand c'est faisable), puis complète au hasard ; plus de séries que de thèmes votés → **refusé**. Une configuration réussie clôt le vote (`VotesThemesMisAJour` avec `ouvert: false`) |
| `AuthenticateAdmin(password)` *(host ou joueur)* | Authentifie la connexion courante comme admin (V2, `Admin:RemoteControlPassword`, distinct du `hostSecret`) — voir "Contrôle admin depuis l'app Flutter" section 2. Débloque `PauseGame`/`ResumeGame`/`ShowLeaderboard`/`EndGame`/`SignalerMorceau` en plus du host, jamais les actions ci-dessus qui restent exclusives au host web |
| `SignalerMorceau(SignalementRequestDto)` *(host ou admin)* | V2, section 12.4 — `{ trackId, raison, commentaire? }`. Vérifie que `trackId` a bien été joué dans la session, déduplique même morceau + même raison + même partie. Retourne `{ flagId, dejaSignale }` |

### Méthodes déclenchées par les joueurs

RoundId (V2) : `SubmitAnswer`/`SelectStake`/`SubmitBonusAnswer` reprennent le `RoundId`/`BonusRound.Id` reçu dans l'événement correspondant (`RoundStarted`/`BonusStakeOptions`/`BonusQuestionStarted`) — le serveur ignore silencieusement (même chemin qu'une soumission en double) toute soumission dont le `RoundId` ne correspond plus au round/à la phase bonus courante, ex. réponse arrivée en retard après une reconnexion pendant que le round suivant a déjà démarré.

| Méthode | Effet |
|---|---|
| `JoinGame(code, nom, playerId, jeton)` | Rejoint la partie, ou s'y réassocie explicitement. **Jeton (audit 2026-11-10)** : au premier join, le serveur renvoie `jeton`, un secret propre au joueur (jamais diffusé aux autres) ; il est exigé pour reprendre un `playerId` déjà inscrit (les `playerId` circulent dans tous les DTO publics, n'importe quel client pouvait sinon usurper un joueur). Si le joueur était connecté depuis un autre appareil, l'ancienne connexion est détachée du groupe et reçoit `SessionRemplacee`. Le nom est nettoyé (1 à 24 caractères, sans caractères de contrôle). Un nouveau joueur dont le pseudo est déjà pris dans la partie (casse ignorée) est refusé (review 2026-12-12 : deux « Julie » étaient indiscernables sur la TV) ; en mode équipes il est placé d'office dans l'équipe la moins nombreuse s'il arrive au lobby ; arrivé en cours de partie, il choisit lui-même son équipe (bandeau dans l'app), pour ne pas faire chuter d'office la moyenne d'une équipe (section 8). Le résultat porte aussi `enPause`, `etat` (`Lobby`/`EnCours`/`Termine`) et `estAdmin`. `playerId` est un identifiant stable généré et persisté côté client Flutter (pas le `connectionId` SignalR, qui change à chaque reconnexion). Si ce `playerId` existe déjà dans la partie, le serveur réassocie simplement le nouveau `connectionId` au `Player` existant et renvoie son état (score, équipe, phase en cours) au lieu de créer un nouveau joueur. Depuis V2, ce rattachement se fait aussi automatiquement à la connexion (voir "Reconnexion automatique" ci-dessous) — `JoinGame` reste nécessaire pour le tout premier join (poser le pseudo) et sert de filet de sécurité si l'automatique échoue |
| `JoinTeam(teamId)` | Rejoint (ou change d')équipe — au lobby uniquement une fois qu'on a une équipe (section 8). La liste des équipes disponibles est renvoyée par `JoinGame`, pas besoin d'appel séparé pour les découvrir |
| `SubmitAnswer({ roundId, reponse })` | Soumet une réponse (round classique). En QCM, `reponse` est l'`optionId` opaque de l'option choisie (voir `RoundStarted`), jamais un `TrackId` |
| `SelectStake({ roundId, palierIndex })` | Choisit un palier de mise (phase 1 bonus). `palierIndex` hors bornes refusé (audit 2026-11-10, critique : il faisait planter le règlement des mises et figeait la partie). Si la mise est acceptée, diffuse `MiseEnregistree` (2026-10-17) |
| `QuitterPartie()` | (2026-10-17) Départ volontaire depuis l'app. Au lobby : joueur retiré (votes compris). En partie : `Player.APartie = true` — gardé au classement avec son score, plus de pénalité d'absence ni de palier bonus par défaut, mise déjà posée ni gagnée ni perdue. Diffuse `PlayerLeft`. L'app oublie le code ; `OnConnectedAsync` ne rattache jamais en silence un joueur parti — seul un `JoinGame` explicite (même `playerId`) le fait revenir, score repris. `RejouerPartie` ne réinscrit pas les joueurs partis |
| `VoterThemes(themes[])` | (2026-10-17) Remplace entièrement les votes du joueur tant que le vote est ouvert et la partie au lobby — au plus `votesParJoueur`, uniquement parmi les thèmes proposés (sinon renvoie `false`). Diffuse `VotesThemesMisAJour` |
| `SubmitBonusAnswer({ roundId, reponse })` | Soumet une réponse (phase 2 bonus) — même format que `SubmitAnswer` |
| `UtiliserJoker(roundId)` | V2, section 12.7 — active le joker sur le round classique en cours, renvoie un `JokerIndiceDto` à l'appelant seul (jamais en bonus, jamais après réponse, jamais en pause, jamais deux fois) |

### Reconnexion automatique (V2)

`GameHub.OnConnectedAsync` — le client Flutter ouvre le hub avec `/hubs/game?code=XXXX&playerId=...&jeton=...` dès que le code de partie est connu (le jeton est exigé depuis l'audit 2026-11-10, voir `JoinGame`) (avant : pas de query string). SignalR réutilise cette même URL à chaque reconnexion transport (`withAutomaticReconnect`), donc ce handler s'exécute à chaque (re)connexion :

- Si `code`/`playerId` sont présents et correspondent à un `Player` déjà enregistré dans cette partie : réassocie le nouveau `ConnectionId` (même effet que la réassociation faite par `JoinGame`), rattache la connexion au groupe SignalR, puis envoie à l'appelant un événement `EtatCourant` (score, équipe, phase de jeu en cours — même contenu que ce que `JoinGame` renvoie) et diffuse `PlayerReconnected` aux autres. Le joueur peut ainsi répondre immédiatement au round/à la phase bonus en cours, sans jamais rappeler `JoinGame` lui-même.
- Ne concerne jamais le host : `RejoinAsHost` reste le seul chemin de resynchronisation host, authentifié par `hostSecret` (une simple query string non authentifiée serait insuffisante pour ce rôle).
- **Délai de grâce** (`GameConfig.DelaiGraceDeconnexionMs`, 5000 ms par défaut) : `OnDisconnectedAsync` passe `EstConnecte` à faux tout de suite (pas de pénalité d'absence ni de blocage du reveal pendant le délai) mais attend ce délai avant de diffuser `PlayerDisconnected`, en revérifiant qu'aucune reconnexion n'a entre-temps réassocié un nouveau `ConnectionId` au joueur — une micro-coupure (verrouillage d'écran, changement de réseau) ne fait donc pas clignoter l'indicateur de connexion côté host.

### Événements diffusés par le serveur

| Événement | Contenu |
|---|---|
| `PlayerJoined` | Infos du joueur (nouveau joueur) |
| `PlayerAnswered` | `{ playerId, tempsEcouleMs }` — diffusé à tout le groupe dès qu'une réponse est enregistrée (round ou bonus), jamais la réponse ni son exactitude : réaction visuelle et classement de rapidité sur l'écran public, compteur « x/y ont répondu » sur les téléphones |
| `SessionRemplacee` | (audit 2026-11-10) Envoyé à l'ancienne connexion d'un joueur repris sur un autre appareil (`JoinGame`/reconnexion avec le même `playerId` et jeton) — l'app arrête de se reconnecter et revient à l'écran « rejoindre » |
| `PlayerReconnected` / `PlayerDisconnected` | Changement d'état `estConnecté` d'un joueur existant (perte réseau, reconnexion) — `PlayerDisconnected` différé du délai de grâce, voir "Reconnexion automatique" |
| `PlayerTeamChanged` | Un joueur a rejoint (ou changé d')équipe |
| `PlayerLeft` | (2026-10-17) `{ playerId, retire }` — départ volontaire (`QuitterPartie`). `retire: true` au lobby (joueur supprimé), `false` en partie (gardé au classement, plus attendu). `PlayerSummaryDto.aPartie` reflète ce second cas dans le roster de `JoinGame` |
| `VoteThemesOuvert` | (2026-10-17) `{ votesParJoueur, themes }` — ouverture du vote. L'état du vote (`ouvert`, `votesParJoueur`, `themes`, `mesVotes`) est aussi renvoyé par `JoinGame`/`EtatCourant` (`voteThemes`) et le décompte par `RejoinAsHost` (`votesThemes`) |
| `VotesThemesMisAJour` | (2026-10-17) `{ ouvert, votes: [{theme, nombre}], votants, themesDistincts, themesRetenus? }` — décompte public, jamais qui a voté quoi. `themesDistincts` = nombre maximal de séries jouables. `themesRetenus` : thèmes tirés par le dernier `ConfigurerPartie(utiliserVotes)`, dans l'ordre des séries (A en premier) — null avant, après une réouverture du vote ou une reconfiguration sans les votes ; la TV met ce tirage en scène (roulette) au lobby |
| `MiseEnregistree` | (2026-10-17) `{ playerId }` — un joueur a verrouillé sa mise bonus, jamais le palier choisi. L'écran public anime l'avatar du joueur |
| `EtatCourant` *(V2, joueur uniquement)* | Envoyé par `OnConnectedAsync` lors d'une reconnexion automatique — score, équipe, phase de jeu en cours (même contenu que le `EtatCourant` renvoyé par `JoinGame`), voir "Reconnexion automatique" |
| `SerieAnnoncee` | Index de la série qui commence + ses tags (thème) — voir `AnnoncerSerieCourante()`. Retour utilisateur du 2026-08-24 : auparavant affiché uniquement côté host/écran public, jamais diffusé aux joueurs |
| `RoundStarted` | `RoundId` (V2, à renvoyer dans `SubmitAnswer`), morceau (mode-dépendant), mode, cible (Titre/Auteur/Film/Année — voir section 6), URL audio + `refrainStartMs` (host uniquement — mémorisé côté host, appliqué au moment du `RoundEnded`, pas pendant la découverte). Options QCM (si applicable) : `{ optionId, texte }` — un identifiant opaque (à renvoyer dans `SubmitAnswer`) et le seul texte à afficher pour la cible (titre, premier artiste crédité, film), feinte éventuelle comprise. Audit 2026-11-10 : les options portaient le `TrackId` et les trois champs titre/artiste/film, ce qui permettait de télécharger le MP3 de chaque option et d'en déduire la réponse ; `AnneeOptions` (V2) à la place de `QcmOptions` si la cible est Année. Version joueurs : `JokerIndice` (V2, section 12.7), toujours `null` sauf reconstruction après reconnexion si ce joueur avait déjà utilisé son joker sur ce round |
| `JokerUtilise` *(V2, section 12.7)* | `{ playerId }` — diffusé à tout le groupe quand un joueur active son joker, ne révèle jamais l'effet ni la cible |
| `ScoreUpdate` | Scores à jour de tous les joueurs. **Diffusé uniquement après un reveal** (`RoundEnded`/`BonusResult`) et après une correction manuelle hors phase de réponse — review fonctionnelle 2026-12-12 : envoyé à chaque `SubmitAnswer`, il trahissait l'exactitude de la réponse (score qui monte ou descend) avant le reveal |
| `ReponseCorrigee` *(joueur concerné uniquement, 2026-12-12)* | `{ roundId, playerId, estCorrecte, points }` — le host a corrigé sa réponse à la main ; l'app met à jour l'écran de résultat (« Corrigé par le host »), ou affiche un bandeau si le round suivant a déjà démarré |
| `RoundEnded` | Réponse correcte (titre + artiste), `bonneOptionId` en QCM, détail des points de chacun (`reponse` = texte de l'option choisie en QCM) (`EcartAnnee` par joueur si la cible était Année, V2), cible du round, film déduit et année réelle (`Cible`/`Film`/`Annee`) — l'écran de révélation met le film ou l'année en avant selon `Cible`. `roundId` (2026-12-12) : identité du round révélé, reprise par `ValidateAnswerManually` et `ReponseCorrigee`. Le téléphone affiche « Ta réponse : … » sous le résultat |
| `BonusStakeOptions` | `RoundId` (V2, identité du `BonusRound`, stable entre les deux phases), les 4 paliers de la série courante |
| `BonusQuestionStarted` | Morceau révélé, timer fixe démarré + `refrainStartMs` (host uniquement — appliqué au `BonusResult`, pas pendant la devinette). Les deux versions (host et joueurs) incluent la cible (Titre/Auteur/Film/Année). `estCourse` (Qcm uniquement, voir section 7) : révélé ici, jamais avant. `AnneeOptions` (V2) : voir `RoundStarted` |
| `BonusResult` | Résultat de chaque joueur (mise gagnée/perdue, `EcartAnnee` si pertinent), cible, film déduit et année réelle (mêmes champs que `RoundEnded`). `estCourse` : si vrai, seul le premier répondant apparaît dans `resultats` — voir section 7 |
| `LeaderboardShown` | Classement général — automatique en fin de certaines séries (voir section 7) ou manuel (`ShowLeaderboard`) |
| `CommandeHost` | (lot 3) Envoyé à la page host seule par `EnvoyerCommandeHost` : `{commande}` (`suivant` = Espace, `reecouter` = R), exécuté comme le raccourci clavier |
| `EtatRegie` | (lot 3) Envoyé aux admins seuls : `{libelleAction, actionDisponible}` — ce que ferait « Action suivante » sur la page host, pour la télécommande. Renvoyé à l'authentification admin |
| `GamePaused` / `GameResumed` | État de pause |
| `GameEnded` | Scores finaux (`score`, même forme que `ScoreUpdate`) + `titres` (V2, section 12.6) — voir "Titres de fin de partie" |
| `GameRestarted` | Diffusé après `RejouerPartie()` — ramène tous les clients à l'écran du lobby (même code, mêmes joueurs, scores à zéro) |
| `SalonFerme` | (2026-09-27) Diffusé par `FermerSalon()` aux joueurs (pas au host) — l'app oublie le code de partie, remet son état à zéro et revient à l'écran « rejoindre » |

## 11. Paramètres de configuration

Tous ces éléments sont des paramètres de partie/série, pas des valeurs figées dans le code :

| Paramètre | Niveau | Notes |
|---|---|---|
| Nombre de rounds classiques par série | Série | Peut varier d'une série à l'autre au sein d'une même partie |
| Durée de la fenêtre de réponse (round classique) | Série ou global | Utilisée dans la formule de scoring dégressif |
| Durée de la phase mise (question bonus) | Série | Délai avant application du palier "safe" par défaut |
| Durée de la phase question (question bonus) | Série | Pas de dégressivité, juste une limite dure |
| Paliers de mise (4 valeurs) | Série | Calculés par le serveur, voir section 7 |
| Facteur de progression des paliers (`FacteurProgressionPaliers`) | Global | 1.6 par défaut (V2) — ratio géométrique constant entre séries, voir section 7 |
| Pénalité d'absence de réponse (`PenaliteAbsenceReponse`) | Série | -5 par défaut (brièvement -2 en V2, voir section 6) |
| Probabilité d'un QCM piège réel (`trapWith`) | Global | 5 % par défaut, ajustable |
| Probabilité d'une feinte champ croisé | Global | 10 % par défaut, ajustable |
| Probabilité d'une feinte texte inventé (`trapTextArtist`) | Global | 5 % par défaut, ajustable, cible Auteur uniquement |
| Seuil de tolérance Levenshtein (ratio) | Global | Voir recommandation ci-dessous |
| Longueur minimale pour le ratio (`LongueurMinimalePourTolerance`) | Global | 10 caractères par défaut — en dessous, tolérance fixe (voir recommandation ci-dessous) |
| Longueur minimale pour toute tolérance (`LongueurMinimalePourToleranceFixe`) | Global | 4 caractères par défaut — en dessous, réponse exacte exigée |
| Tolérance fixe zone intermédiaire (`ToleranceFixeReponseCourte`) | Global | 2 caractères d'écart par défaut, entre `LongueurMinimalePourToleranceFixeComplete` et `LongueurMinimalePourTolerance` |
| Zone très courte (`LongueurMinimalePourToleranceFixeComplete`, `ToleranceFixeReponseTresCourte`) | Global | (audit 2026-11-10) 6 caractères / 1 caractère d'écart par défaut — de 4 à 5 caractères, un seul écart toléré (« Mike » n'est plus accepté pour « Muse », ni « ABBA » pour « Aqua ») |
| Paliers de mise de base (`PaliersMiseBase`) | Global | `[10, 20, 30, 50]` par défaut (audit 2026-11-10) — série 1, multipliés ensuite par `FacteurProgressionPaliers^index`, voir section 7 |
| Nombre de distracteurs QCM (`NombreDistracteursQcm`) | Global | 3 par défaut (4 options), entre 1 et 5 (audit 2026-11-10) — jamais deux options au même libellé : moins d'options plutôt qu'un doublon visible |
| Probabilité de mode "course" (question bonus, Qcm uniquement) | Global | 50 % par défaut, voir section 7 |
| Ralentissement audio (question bonus) | Global | Activé/désactivé + facteur de ralentissement (0.65 par défaut), voir section 7 |
| Affichage du tableau général | Partie | Automatique : 1 fois à la moitié (< 7 séries) ou 2 fois au tiers/deux tiers (≥ 7 séries), jamais après la dernière ; manuel à tout moment (L) — voir section 7 |
| Écart avec le joueur devant (`AfficherEcart`) | Partie | Activé par défaut (refonte UI lot 3) — case dans les réglages avancés du host, transmis via `ConfigurerPartieRequestDto.AfficherEcart`, `SerieAnnoncee` et le join |
| Mode équipe | Partie | Activé/désactivé, voir section 8 |
| Poids de tirage des cibles (`PoidsCibleTitre`/`PoidsCibleAuteur`/`PoidsCibleAnnee`) | Global | 40/40/20 par défaut (V2) — `PoidsCibleAnnee` ignoré tant que le quota ci-dessous est actif — voir section 6 |
| Questions Année par série (`QuestionsAnneeParSerie`) | Global | 1 par défaut, bonus compris (2026-10-25) ; `null` = tirage pondéré, `0` = jamais — voir section 6 |
| Tolérance Année, mode saisie (`ToleranceAnnee`) | Série | 3 ans par défaut (V2) — dégressivité par proximité, voir section 6 |
| Pénalité Année au-delà de la tolérance (`EcartAnneePenaliteMax`, `PenaliteAnneeMaxRatio`) | Série | 12 ans / 1.0 par défaut — pénalité proportionnelle à l'écart, maximale (−100 % de pointsEnJeu) à 15 ans d'écart, voir section 6 |
| Tolérance Année, question bonus (`ToleranceAnneeBonus`) | Série | 1 an par défaut (V2) — tout ou rien, pas de dégressivité |
| Délai de grâce avant `PlayerDisconnected` (`DelaiGraceDeconnexionMs`) | Global | 5000 ms par défaut (V2) — voir section 10, "Reconnexion automatique" |
| Exclusion des morceaux signalés (`ExclureMorceauxSignales`) | Global | `true` par défaut (V2) — voir section 4, "flags.json" |

Concrètement, ça se traduit par une classe `SeriesConfig` (nombre de rounds, durée réponse, paliers de mise, durées des phases bonus) instanciée par série au moment de `ConfigurerPartie`, plutôt que des constantes fixes dans le code. Depuis l'audit 2026-11-10, `ConfigurerPartie` valide ces valeurs avant de les appliquer (`Application/Sessions/ConfigurationPartieValidator`) : 1 à 26 séries, 0 à 100 rounds, durées entre 100 ms et 600 s, `0 ≤ PointsMin ≤ PointsMax`, pénalités cohérentes, paliers et distracteurs bien formés — une fenêtre de réponse à 0 divisait par zéro dans le scoring.

**Comparaison des réponses tapées** (`AnswerMatcher`, audit 2026-11-10, retour utilisateur) : la normalisation ramène les lettres sans décomposition Unicode à l'alphabet latin (`ø`→`o`, `œ`→`oe`, `æ`→`ae`, `ß`→`ss`…) — « MØ » s'écrit « mo » et sa première lettre correspond à la tuile O. `&`, `+`, `and` et `et` sont interchangeables, et le texte attendu est aussi accepté sans son `&` (« Earth Wind Fire »).

### Seuil de tolérance Levenshtein — recommandation

Aucune valeur universelle ne convient à tous les titres (un titre de 3 caractères et un de 30 caractères n'ont pas la même tolérance à l'erreur). Je recommande un seuil proportionnel à la longueur du texte normalisé (minuscules, accents retirés, ponctuation ignorée) :

```
seuil = max(1, floor(longueur(texteNormalisé) × 0.2))
```

Concrètement : ~20 % de caractères d'écart tolérés, avec un minimum de 1. Ça reste un point de départ — à ajuster après quelques parties de test si ça se montre trop laxiste (des réponses clairement fausses validées) ou trop strict (des réponses correctes rejetées pour une faute de frappe).

**Correction (retour utilisateur)** : ce seuil minimal d'1 caractère rendait presque n'importe quelle réponse acceptable sur un texte très court (ex. "Xo" accepté pour "Go", distance 1 ≤ seuil 1). En dessous de `LongueurMinimalePourTolerance` (10 caractères par défaut, texte normalisé), la tolérance était désactivée : seule une réponse strictement exacte était acceptée. Au-delà, la formule ci-dessus s'applique normalement.

**Deuxième correction (retour utilisateur)** : ce "tout ou rien" en dessous de 10 caractères était devenu trop strict dans l'autre sens — "Hayley" tapé pour "Halsey" (6 caractères, distance 2) comptait faux. Trois zones désormais, selon la longueur du texte attendu normalisé :

```
longueur < LongueurMinimalePourToleranceFixe (4)        -> réponse exacte exigée
LongueurMinimalePourToleranceFixe <= longueur < LongueurMinimalePourTolerance (10)
                                                          -> distance <= ToleranceFixeReponseCourte (2)
longueur >= LongueurMinimalePourTolerance (10)           -> seuil = max(1, floor(longueur × 0.2)) [formule ci-dessus]
```

La zone intermédiaire évite à la fois le laxisme sur un texte à 2-3 lettres (toujours réponse exacte) et la sévérité excessive sur un nom à 5-9 lettres (2 caractères d'écart tolérés, indépendamment du ratio qui donnerait un seuil ridiculement bas).

**Article de tête facultatif (review fonctionnelle 2026-12-12)** : « Beatles » comptait faux pour « The Beatles » (distance 4 > seuil). Un article initial (`the`, `le`, `la`, `les`, `l'`) est désormais facultatif des deux côtés : la réponse et chaque variante attendue sont aussi comparées sans leur article (`ArticlesInitiaux`), chacune avec la tolérance de sa propre longueur. En Première lettre, l'initiale du texte complet ou celle du texte sans article sont acceptées (« T » ou « B » pour « The Beatles »). Un article seul (« The ») reste faux.

### Outil de curation des tags

Plutôt qu'une interface web dédiée (temps de dev pour un usage ponctuel), un aller-retour par tableur — implémenté dans `data/scripts/` suite au retour utilisateur du 2026-08-24 (morceaux "variété française" mal tagués "electro" par le bucketing automatique, voir section 3 point 3) :

1. `python data/scripts/export_tags_csv.py [--tag TAG]` : `tracks.json` → CSV avec colonnes `id`, `title`, `artist`, `year`, `genres` (lecture seule), `tags` (éditable) — `--tag` limite l'export à une seule catégorie à relire (ex. `--tag electro`).
2. Édition de la colonne `tags` au tableur (Excel — encodage `utf-8-sig`) — tri, filtre, remplissage par glisser-copier pour les morceaux d'un même thème.
3. `python data/scripts/import_tags_csv.py CHEMIN.csv [--dry-run]` : réinjecte uniquement la colonne `tags` par `id` (les autres colonnes du CSV sont ignorées) — un CSV filtré par `--tag` peut être réimporté tel quel sans toucher au reste du catalogue.

Plus rapide à mettre en place qu'une UI web, et plus confortable pour l'édition en masse de ~1000 lignes.

**Règle du genre large (2026-10-09)** — les tags servent à composer des séries thématiques et à ancrer le QCM, la règle part donc de cet usage : un **genre principal** obligatoire (sauf Disney/comptine), un **second genre seulement si le morceau aurait clairement sa place dans une série de ce genre** sans détonner (dans le doute, aucun), et **`pop` n'est jamais un second genre**. Avant cette règle, le second tag était posé de façon irrégulière (181 "pop + rock" contre 131 "rock" seul), ce qui rendait la référence humaine inutilisable pour mesurer une suggestion automatique.

**Liste des genres larges (2026-10-25)** — un tag = une série qu'on jouerait en soirée et qu'un non-musicien reconnaît à l'oreille ; le détail fin reste dans `genres`. Frontières :
- `pop` : chansons pop, y compris la synthpop des années 80 et l'électro-pop chantée (une chanteuse/un chanteur pop avec des synthés reste `pop`).
- `rock` : rock, hard rock, punk, metal (`metal` fusionné dans `rock` : 14 morceaux, trop peu pour une série).
- `rap` : rap, hip-hop, drill.
- `eurodance` : les tubes dance des années 80-90 « qui font bouger » au son électronique/synthétique — dance 90 (Corona, Ace of Base, 2 Unlimited), euro-disco et synthpop dansante des années 80 (Modern Talking, a-ha, *Voyage voyage*), hits dance fin 90/début 2000 (Eiffel 65, O-Zone). Définition élargie le 2026-10-25 d'après la relecture de l'organisateur (le nom reste `eurodance`). `electro`, `pop` ou `funk-disco` peuvent s'y ajouter en second.
- Chanson pop en français : `pop` + `variete-francaise` ; tube pop-rock : `pop` + `rock` (précisions du 2026-10-25, d'après la relecture).
- `electro` : musique de club/DJ (house, french touch, EDM, trance) — l'artiste est souvent un DJ/producteur, le morceau est fait pour la piste de danse.
- `funk-disco` : disco, funk, hi-NRG — découpé de l'ancien `rnb-funk-jazz`.
- `rnb-soul` : R&B, soul, Motown, et le peu de jazz/blues du catalogue — découpé de l'ancien `rnb-funk-jazz` (tag le moins précis à la mesure : il mélangeait Donna Summer, Stevie Wonder, Thomas Dutronc et Chris Brown).
- `variete-francaise`, `latino`, `monde` : inchangés.
- `disney` : un morceau lié à un Disney/Pixar (y compris en version française) ne porte **que** `disney`, plus sa décennie — **aucun genre large**, pour qu'il ne compte dans aucune autre catégorie (règle du 2026-10-25). Côté jeu c'était déjà garanti pour les séries (`RoundService.FiltrerParTagsOuGenres` écarte les morceaux `disney` de toute série non Disney) ; la règle rend les tags cohérents avec ça (titres de fin de partie, ancre QCM). La décennie reste : `apply_reissue_years.py` la recalcule depuis `year`.
- `film-serie` (2026-10-28) : un morceau importé pour ce thème (`data/scripts/film_serie.csv` → `fetch_spotify_search.py` → `download_audio.py`) ne porte **que** `film-serie`, pas même sa décennie (`apply_reissue_years.py` ne l'ajoute pas), plus le champ `oeuvre`. Un morceau déjà au catalogue et aussi connu que son film garde ses tags et reçoit `film-serie` en plus (`appliquer_tag_oeuvre.py`) — morceau « double », voir section 6.

Migration de l'existant : `data/scripts/migrer_tags_genres.py` (CSV à valider au tableur, réimport par `import_tags_csv.py`).

Suggestion par modèle local (`suggest_tags_llm.py`, Ollama sur le PC, jamais sur le Pi) et remise d'aplomb de la référence (`audit_tags_llm.py`) suivent le même aller-retour tableur — rien n'écrit dans `tracks.json` hors `import_tags_csv.py` :
- `suggest_tags_llm.py [--evaluer]` : le modèle répond `genrePrincipal` + `genreSecondaire` avec la règle ci-dessus dans ses consignes ; `--evaluer` le mesure sur les morceaux déjà relus.
- `audit_tags_llm.py aveugle` puis `comparer` : relecture à l'aveugle d'un échantillon de désaccords humain/modèle, pour savoir qui avait raison ; produit un CSV réimportable.
- `audit_tags_llm.py relecture` : exporte les désaccords restants avec la suggestion du modèle à côté, pour corriger la référence selon la règle.

### Pipeline difficulté / pièges / signalements (V2, sections 12.2/12.3/12.4)

Même principe que l'outil de curation des tags ci-dessus — le script propose un CSV, l'organisateur tranche au tableur, un second script réinjecte. `data/scripts/stats_common.py` (module partagé, jamais exécuté seul) lit `stats.json` v2 (`Reponses`/`Confusions`) et calcule les taux par morceau, pour éviter de dupliquer cette lecture entre les scripts ci-dessous.

**Difficulté mesurée** (12.2) — une information pour l'organisateur, **jamais** lue par le moteur de jeu (`SelectionnerMorceaux`, le choix de la cible et la génération QCM ignorent tout ce qui suit) :

1. `python data/scripts/report_difficulty.py [--tag TAG] [--sans-bonus] [--min-n 5] [--seuil-facile 0.70] [--seuil-difficile 0.30]` : `stats.json` + `tracks.json` (lecture seule) → CSV trié du plus dur au plus facile. Colonnes : `id, title, artist, year, tags, n, tauxReussite, tauxTitre, tauxAuteur, tauxAnnee, tauxAbsence, tempsMoyenBonneReponseS, niveau` — `niveau` vaut `facile`/`moyen`/`difficile` selon les seuils, ou `insuffisant` si `n < --min-n`. `--sans-bonus` exclut les réponses données en question bonus (audio ralenti, donc biaisées).
2. `export_tags_csv.py` gagne au passage une colonne `tauxReussite` (même module `stats_common.py`), lecture seule pendant la curation des tags — ignorée par `import_tags_csv.py`.

**Pièges détectés automatiquement** (12.3) — repère les paires réellement confondues par les joueurs, pour alimenter `trapWith` :

1. `python data/scripts/suggest_traps.py [--presente-min 3] [--choisi-min 2] [--taux-min 0.4]` : lit `Confusions` dans `stats.json`, candidate une paire (X, Y) si `Presente >= --presente-min`, `Choisi >= --choisi-min` et `Choisi / Presente >= --taux-min` (trois seuils ajustables — volume de parties familiales faible). Exclut les paires déjà dans `trapWith`. CSV : `id, title, artist, confonduId, confonduTitle, confonduArtist, presente, choisi, taux, symetrique, valider` (`symetrique=oui` si la confusion existe aussi dans l'autre sens) — colonne `valider` vide, à remplir `x` pour les paires retenues.
2. `python data/scripts/import_traps_csv.py CHEMIN.csv [--dry-run]` : pour chaque ligne `valider=x`, ajoute `confonduId` au `trapWith` de `id` (et l'inverse si `symetrique=oui`). N'enlève jamais rien, idempotent, écriture atomique de `tracks.json`.

**Signalement en direct** (12.4) — traite après coup les morceaux signalés en partie (voir section 4, "flags.json") :

1. `python data/scripts/export_flags_csv.py [--ouverts] [--raison RAISON] [--ids-only]` : `flags.json` + `flags_resolutions.json` (lecture seule) → CSV `flagId, date, trackId, title, artist, youtubeUrl, raison, commentaire, serieTags, resolution`. `--ouverts` limite aux signalements pas encore résolus ; `--ids-only` sort une seule colonne `id` (trackId dédoublonné), directement réutilisable par `redownload_tracks.py --csv`.
2. Remplissage de la colonne `resolution` (`corrige`/`ignore`/`retire`) au tableur.
3. `python data/scripts/import_flag_resolutions.py CHEMIN.csv [--dry-run]` : reporte cette colonne dans `flags_resolutions.json` uniquement (jamais `tracks.json` ni `flags.json`) — écriture atomique, idempotent, une ligne à `resolution` vide (signalement encore ouvert) est ignorée.

### Égalités en fin de partie

Décision : les égalités sont acceptées telles quelles, pas de mécanisme de départage. Le classement final peut afficher plusieurs joueurs ex-æquo. Rang affiché = 1 + nombre de scores strictement supérieurs (review 2026-12-12) : deux ex æquo partagent la médaille sur la TV comme sur le téléphone, au lieu de recevoir l'or et l'argent selon l'ordre de tri. En mode équipes, le classement des équipes passe en tête, les joueurs ensuite.

### Titres de fin de partie (V2, section 12.6)

`Blindify.Application.Awards.TitresService.CalculerTitres(GameSession, Func<string, Track?>)` — statique et pur, zéro dépendance ASP.NET Core, appelé une seule fois par `GameHub.EndGame()`. Rejoue `Reponses`/`Mises` de toutes les séries pour calculer 10 statistiques par joueur, puis attribue les titres suivants (seuil minimal entre parenthèses) :

| Code | Titre | Règle | Seuil |
|---|---|---|---|
| `ECLAIR` | Éclair | Plus petit temps moyen sur les bonnes réponses (round classique) | 3 bonnes réponses |
| `SNIPER` | Sniper | Meilleur taux de bonnes réponses parmi les réponses données (round classique) | Avoir répondu à 50 % des rounds |
| `SPECIALISTE` | Spécialiste {tag} | Meilleur taux sur un tag (décennie/genre) — le tag retenu est celui où le joueur brille le plus | 3 rounds sur le tag, taux ≥ 75 %, tag présent sur moins de 80 % des rounds classiques de la partie |
| `HORLOGE` | Horloge suisse | Plus petit écart moyen en cible Année (round classique + bonus) | 2 réponses en cible Année |
| `ROI_BONUS` | Roi du bonus | Plus de points nets gagnés en questions bonus | Gain net > 0 |
| `KAMIKAZE` | Kamikaze | Plus grande part de mises au palier maximum (index 3) | 2 mises bonus |
| `PRUDENT` | Tortue prudente | Plus de mises au palier safe (index 0) + d'abstentions bonus | 3 occurrences |
| `REMONTADA` | Remontada | Plus forte progression de classement entre la mi-partie (rejouée à partir des événements) et le classement final (`Player.Score`) | 2 places gagnées |
| `PANNEAU` | Tombé dans le panneau | Plus de réponses sur une option piège (`trapWith`) ou une feinte (round classique + bonus) | 2 occurrences |
| `JOKER_GACHE` | Joker gâché | A utilisé son joker et s'est quand même trompé (V2, section 12.7) — le plus tôt dans la partie en cas d'égalité | Au moins une occurrence |
| `CHAT_NOIR` | Chat noir | Plus de points perdus en mauvaises réponses (non absentes, round classique + bonus) | Somme négative |
| `FIDELE` | Présent jusqu'au bout | Titre de repli | Toujours éligible |

Attribution : pour chaque titre, les joueurs à égalité sur la meilleure valeur mesurée le partagent tous. Les titres sont ensuite distribués du plus rare (le moins de gagnants) au plus courant — égalité de rareté départagée par l'ordre du tableau ci-dessus — avec un plafond de **2 titres par joueur** : un joueur déjà à son plafond est retiré du groupe de gagnants d'un titre (les autres gagnants du même titre le reçoivent quand même) ; si le seul gagnant d'un titre est plafonné, ce titre n'est décerné à personne plutôt que d'être reporté sur un autre joueur. Tout joueur qui termine sans le moindre titre reçoit `FIDELE` (entrée partagée).

Le DTO `TitreDto { Code, Libelle, Description, PlayerIds[] }` est identique pour host et joueurs — `Description` contient déjà la valeur mesurée en toutes lettres (ex. "2,4 s en moyenne"), aucun secret à protéger contrairement aux DTOs de round. En mode équipe, les titres restent **individuels** (les réponses le sont déjà, voir section 8) — aucune agrégation par équipe.

Affichage : côté joueur (`ended_screen.dart`), les titres apparaissent sous le podium, ceux du joueur courant mis en évidence. Côté host/écran public, un défilement séquentiel (~4 s/titre, `main.js:demarrerDefilementTitres`) démarre juste après `GameEnded` ; le bouton "Titre suivant" permet au host d'avancer immédiatement (interruption du minuteur en cours).

**Mises en scène de l'écran public (2026-12-14)** — `host/display-animations.js`, purement visuel (tirage des thèmes, annonce de série, tableau général, podium, révélation, titres, joker, arrivées). Le téléphone ne doit jamais dévoiler un résultat avant la TV, d'où trois durées à garder identiques des deux côtés : le podium de 8 s qui précède les titres (`DUREE_PODIUM_MS` dans `main.js` et `display-animations.js`, `_dureePodium` dans `ended_screen.dart`), le rythme du tirage (`instantsTirage` en JS et dans `tirage_themes.dart`), et le défilement du thème à l'annonce de série (`DUREE_MACHINE_A_SOUS_MS`, `_delaiThemeSurprise` dans `serie_intro_screen.dart`).
