# DASHBOARD : probabilités du marché crypto

Page : https://cedrictafari-maker.github.io/dashboard-crypto/DASHBOARD/

| Fichier | Rôle |
|---|---|
| `index.html` | La page. À ouvrir en ligne ou par double-clic. |
| `moteur.js` | Récupération des données et calcul des probabilités. |
| `aide.js` | Textes des fiches « Comprendre » et du glossaire. Modifiable sans risque. |
| `calendrier.js` | Dates officielles 2027 (Fed, inflation, emploi). À compléter chaque décembre. |
| `mise-a-jour.js` | Lancé deux fois par jour par GitHub : macro FRED et carnet de prévisions. |
| `../.github/workflows/dashboard.yml` | L'Action GitHub, à 7 h 40 et 19 h 40 (Lima). |
| `data/` | Rempli automatiquement. Ne pas modifier à la main. |

Flux des ETF Ethereum et Solana : demander une clé sur https://sosovalue.com/developer/dashboard, puis l'ajouter
dans GitHub (Settings > Secrets and variables > Actions) sous le nom `SOSOVALUE_API_KEY`. Ne jamais l'écrire dans un fichier.

Facultatif : si la macro reste vide, créer une clé gratuite sur https://fred.stlouisfed.org/docs/api/api_key.html
et l'ajouter dans GitHub (Settings > Secrets and variables > Actions) sous le nom `FRED_API_KEY`.

Outil pédagogique et statistique. Ce n'est pas un conseil en investissement.
