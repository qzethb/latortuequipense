# Notifications de La Tortue

> **État actuel (11 décembre 2026) : les boutons de notifications sont retirés du site et d'Expression.**
> Plus personne ne peut s'abonner ; le Worker Cloudflare, les workflows GitHub et les service workers
> restent en place, inactifs, pour pouvoir remettre la fonction. Pour la rétablir : remettre le bouton
> (voir l'historique git avant le commit « Retrait des boutons de notifications »), et la rubrique
> « Application et notifications » de `confidentialite.html`.

Ce dossier contient tout ce qu'il faut pour envoyer une notification aux lecteurs quand un article ou une critique paraît. Tout est gratuit.

## Comment ça marche

```
Lecteur ── clique « Activer les notifications » ──► Worker Cloudflare ──► Workers KV
           (pwa.js + sw.js sur le site)               (worker.js)         (liste des abonnés)

Vous ── publiez depuis l'administration ──► GitHub Action « Générer le site »
                                              │  compare sitemap.xml avant / après
                                              ▼
                                       envoyer.mjs ── lit la liste des abonnés (Worker, avec un jeton)
                                              │
                                              └──► service de notification du navigateur ──► appareil du lecteur
```

- **Le site** (GitHub Pages) enregistre le *service worker* `sw.js` et affiche les boutons (`pwa.js`).
- **Le Worker** (`worker.js`) ne fait que garder la liste des abonnés. Il répond sous `latortuequipense.fr/api/push/*`.
- **L'envoi** est fait par GitHub Actions (`envoyer.mjs`), jamais par le Worker : l'offre gratuite de Cloudflare limite à 10 ms de calcul et 50 requêtes sortantes par appel, trop peu pour écrire à beaucoup d'abonnés.
- La liste des abonnés n'est **jamais** dans le dépôt, qui est public.

## Deux applications, deux canaux

La Tortue et Expression sont deux applications installables distinctes, chacune avec son propre *service worker* et donc son propre abonnement. Chaque abonnement porte un **canal** (`tortue` ou `expression`) et ne reçoit que les notifications de son application :

| Application | Canal | Prévenu quand… | Déclencheur |
|---|---|---|---|
| La Tortue | `tortue` | un article ou une critique paraît | workflow « Générer le site » (nouvelle adresse dans `sitemap.xml`) |
| Expression | `expression` | un nouveau numéro paraît | workflow « Prévenir d'un nouveau numéro d'Expression » (nouvel `id` dans `expression/numeros.json`) |

- Un abonnement enregistré avant l'arrivée des canaux n'a pas de canal : il est traité comme un abonné de La Tortue.
- Un même appareil peut être abonné aux deux (deux abonnements indépendants, désactivables séparément).
- Annonce libre : **Actions → Envoyer une notification**, avec le choix `tortue`, `expression` ou `tous`.

## Ce que ça coûte

Rien. Limites de l'offre gratuite de Cloudflare (relevées dans leur documentation le 11 décembre 2026) :

| Ressource | Limite gratuite | Ce que ça change ici |
|---|---|---|
| Requêtes du Worker | 100 000 par jour | Largement suffisant |
| Écritures KV | 1 000 par jour | Au plus 1 000 nouveaux abonnés par jour (une réinscription identique n'écrit rien) |
| Lectures KV | 100 000 par jour | Sans objet : la liste se lit en une seule requête |
| Stockage KV | 1 Go | Un abonné pèse moins de 1 Ko |

GitHub Actions est gratuit et sans limite de minutes sur un dépôt public.

## Mise en service (une seule fois)

À lancer dans un terminal, depuis ce dossier `notifications`.

1. **Installer** : `npm install`
2. **Se connecter à Cloudflare** : `npx wrangler login` (navigateur, compte qui gère `latortuequipense.fr`)
3. **Créer l'espace de stockage** : `npx wrangler kv namespace create ABONNES`, puis coller l'identifiant obtenu dans `wrangler.toml` à la place de `REMPLACER_PAR_L_IDENTIFIANT_KV`.
4. **Choisir un jeton** (un mot de passe long, connu seulement du Worker et de GitHub) :
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
5. **Donner le jeton au Worker** : `npx wrangler secret put ENVOI_TOKEN` (coller le jeton).
6. **Déployer** : `npx wrangler deploy`
7. **Dans GitHub** (Settings → Secrets and variables → Actions → New repository secret), créer trois secrets :
   - `PUSH_ENVOI_TOKEN` : le même jeton qu'à l'étape 5 ;
   - `VAPID_PUBLIC_KEY` et `VAPID_PRIVATE_KEY` : les deux clés du fichier `notifications/secrets/vapid.json` (ignoré par git, il ne quitte jamais votre ordinateur).

Tant que ces trois secrets n'existent pas, l'étape « Prévenir les abonnés » de l'Action ne fait rien et la publication du site n'est pas touchée.

## Vérifier que ça marche

1. Sur le site, en bas d'une page ou sur la page Newsletter, cliquer sur **Activer les notifications** et accepter (pour Expression : bouton **Notifications** de l'en-tête du journal).
2. Dans GitHub : onglet **Actions → Envoyer une notification → Run workflow**, saisir un titre et un texte.
3. La notification arrive sur l'appareil. Toucher la notification ouvre la page indiquée.

## Si quelque chose ne va pas

- **Rien n'arrive** : regarder le journal de l'Action (il indique le nombre d'abonnés et d'envois, jamais leurs adresses).
- **« 401 » dans le journal** : `PUSH_ENVOI_TOKEN` (GitHub) et `ENVOI_TOKEN` (Worker) sont différents.
- **Changer les clés VAPID** : à éviter, tous les abonnés devraient se réabonner. Si c'est nécessaire, générer une nouvelle paire (`node -e "import('web-push').then(m=>console.log(m.default.generateVAPIDKeys()))"`), mettre à jour `pwa-config.js` et les deux secrets GitHub.
- **Abus** : un inconnu peut appeler l'inscription. Le Worker filtre les adresses (seuls les vrais services de notification sont acceptés) et n'écrit rien pour une réinscription identique. En cas d'attaque, ajouter une règle de limitation de débit sur `/api/push/*` dans Cloudflare (Sécurité → WAF → Règles de limitation de débit).

## Tester le code

`npm test` : 12 tests (inscription, jeton, filtrage des adresses, détection des nouveautés, envoi).

## Limites à connaître

- **iPhone et iPad** (iOS 16.4 minimum) : le lecteur doit d'abord ajouter le site à son écran d'accueil, puis ouvrir l'application et y activer les notifications. Dans Safari, le bouton explique la marche à suivre.
- Un lecteur qui désinstalle l'application ou efface les données de son navigateur reste dans la liste jusqu'au prochain envoi : le service de notification répond alors « expiré » et l'abonnement est supprimé automatiquement.
- Un article déjà publié puis modifié ne déclenche pas de nouvelle notification : seule une **nouvelle adresse** dans `sitemap.xml` en déclenche une.
