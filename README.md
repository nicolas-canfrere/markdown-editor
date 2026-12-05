# Markdown Editor

Éditeur Markdown léger et thémable pour Linux, basé sur Electron, CodeMirror 6 et marked.

![Icône](build/icon.png)

## Fonctionnalités

- Coloration syntaxique du Markdown, y compris des blocs de code (selon le langage du bloc).
- Fichiers YAML (`.yaml`, `.yml`) et JSON (`.json`) : coloration et validation (erreurs soulignées, message au survol), sans raccourcis de mise en forme Markdown. Pas d'aperçu, sauf pour les descriptions d'API, reconnues à leur clé `openapi`, `swagger` ou `asyncapi` : rendu Swagger UI ou AsyncAPI, mis à jour pendant la frappe.
- Trois modes d'affichage : Markdown seul, Markdown + aperçu (séparateur redimensionnable, défilement synchronisé), aperçu seul.
- Onglets : plusieurs fichiers ouverts, indicateur de modifications, fermeture au clic du milieu.
- Nouveau, ouvrir (sélection multiple), enregistrer, enregistrer sous, tout enregistrer, fermer, avec confirmation avant de perdre des modifications.
- Thèmes intégrés (clair, sombre, sépia, nord, Dracula, GitHub sombre, Gruvbox sombre et clair) et thèmes personnalisés en CSS.
- Rechercher / remplacer, raccourcis de mise en forme.
- Aperçu : tables GFM, listes de tâches, code coloré, images en chemin relatif, liens d'ancre ; les liens web s'ouvrent dans le navigateur et les liens vers d'autres `.md` dans un nouvel onglet. Le HTML est assaini (DOMPurify).
- Explorateur de dossier en panneau latéral : dossiers et fichiers Markdown, YAML et JSON, fichiers cachés exclus, mis à jour en direct.
- Glisser-déposer de fichiers, ouverture depuis la ligne de commande (dans la fenêtre déjà ouverte).
- Rechargement des fichiers modifiés par un autre programme.
- Restauration de la session : fichiers ouverts, réglages, taille de la fenêtre.

## Installation

```bash
npm install
npm run dist
sudo apt install ./release/markdown-editor-1.0.2.deb
```

Le paquet `.deb` ajoute l'application au menu, l'associe aux fichiers `.md` et configure le bac à sable d'Electron.

Un AppImage est aussi produit dans `release/`. Il nécessite `libfuse2` ; sans elle : `APPIMAGE_EXTRACT_AND_RUN=1 ./release/markdown-editor-1.0.2.AppImage`.

### Mise à jour

Fermer toutes les fenêtres de l'éditeur d'abord : l'application n'accepte qu'une instance, et une instance encore ouverte continue d'exécuter l'ancien code.

Sans changer de version, `--reinstall` est nécessaire, sinon apt considère le paquet comme déjà installé :

```bash
npm run dist
sudo apt install --reinstall ./release/markdown-editor-1.0.2.deb
```

En incrémentant la version (ici 1.0.2 → 1.0.3) :

```bash
npm version patch --no-git-tag-version
npm run dist
sudo apt install ./release/markdown-editor-1.0.3.deb
```

## Développement

```bash
npm install
npm start          # compile le renderer puis lance l'app
npm run watch      # recompile le renderer à chaque modification (relancer/recharger l'app)
```

Sur Ubuntu, Electron installé par npm refuse de démarrer si son bac à sable n'appartient pas à root. Au choix :

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
# ou, pour un essai ponctuel :
npx electron . --no-sandbox
```

## Utilisation

```bash
markdown-editor notes.md autre.md
```

### Raccourcis

| Action | Raccourci |
|---|---|
| Nouveau / Ouvrir | `Ctrl+N` / `Ctrl+O` |
| Ouvrir un dossier / afficher l'explorateur | `Ctrl+Shift+O` / `Ctrl+Shift+E` |
| Enregistrer / Enregistrer sous / Tout enregistrer | `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+Alt+S` |
| Fermer l'onglet | `Ctrl+W` |
| Onglet suivant / précédent | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Markdown seul / les deux / aperçu seul | `Ctrl+1` / `Ctrl+2` / `Ctrl+3` |
| Rechercher / remplacer | `Ctrl+F` |
| Gras / italique / code / lien | `Ctrl+B` / `Ctrl+I` / `Ctrl+E` / `Ctrl+K` |
| Retour à la ligne | `Alt+Z` |
| Taille du texte | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |

## Thèmes personnalisés

Un thème est un fichier CSS dans `~/.config/markdown-editor/themes/`. Son nom de fichier (sans `.css`) est l'identifiant du thème. Au premier lancement, `solarized-dark.css` y est copié comme exemple.

```css
:root[data-theme="mon-theme"] {
  color-scheme: dark;
  --bg: #1b1b1b;
  --fg: #e0e0e0;
  /* … */
}
```

Toutes les variables disponibles sont listées dans `src/themes.css`. Après modification : **Affichage > Thème > Recharger les thèmes**. **Affichage > Thème > Ouvrir le dossier des thèmes** ouvre le dossier.

## Fichiers de configuration

- `~/.config/markdown-editor/settings.json` : thème, mode d'affichage, taille du texte, retour à la ligne, fenêtre, session, dossier de l'explorateur.
- `~/.config/markdown-editor/themes/` : thèmes personnalisés.
