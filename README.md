# C-23x · Beta

Petit jeu 3D dans le navigateur : tu pilotes C-23x, un droïde, sur la passerelle d'un destroyer stellaire, et tu récupères les données une par une.

**Jouer :** ouvre la page GitHub Pages du dépôt sur un ordinateur (clavier nécessaire).

## Commandes

| Touche | Action |
|---|---|
| Z Q S D / flèches | Avancer, tourner, reculer |
| Espace | Voler / se poser |
| A | Antenne : repère les terminaux |
| E | Près d'un terminal : se connecter · ailleurs : ouvrir la Holomap |
| Maj | Replacer la caméra derrière le droïde |
| Molette | Distance de la caméra |

Le son démarre au premier clic ou à la première touche (règle des navigateurs).

## Missions

1. Ouvrir la porte de la zone d'arrivée
2. Trouver la carte à la table holographique
3. Couper l'alarme
4. Ouvrir les portes du milieu
5. Copier les fichiers vaisseaux à l'avant du pont

## Organisation des fichiers

```
index.html            page du jeu
css/style.css         interface (panneaux, Holomap, didacticiel)
js/main.js            tout le jeu (Three.js)
assets/models/        droid.glb, bridge.glb, socket.glb, tie_bomber.glb, lambda_shuttle.glb
assets/sounds/        alarme, téléchargement, réacteur, répliques 1 à 3
assets/images/        stars.jpg (fond étoilé)
```

Three.js et three-mesh-bvh sont chargés depuis le CDN jsDelivr : rien à installer.

## Tester en local

Les modèles sont chargés avec `fetch`, donc il faut un petit serveur (ouvrir `index.html` en double-clic ne marche pas) :

```
python3 -m http.server 8000
```

puis http://localhost:8000

## Crédits

- Droïde C-23x, prise, sons et répliques : Cyprien Vincent
- Décor : « Star Destroyer Bridge » par KLGaming (Sketchfab), CC BY 4.0
- Hologrammes TIE bomber et navette Lambda : StarWars-Universe (Sketchfab), CC BY-NC-SA 4.0 · usage non commercial uniquement

Projet personnel, non commercial.
