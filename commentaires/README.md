# Commentaires — comment tout fonctionne

Les lecteurs peuvent laisser un commentaire sous chaque article et chaque critique de La Tortue, et sous chaque
numéro d'Expression. **Rien n'est publié sans relecture.** Tout tourne sur Cloudflare (Worker + base D1) dans les
offres gratuites, sur le même domaine que le site (`latortuequipense.fr/api/commentaires/…`).

## Le parcours d'un commentaire

1. Le lecteur écrit un pseudo et un texte, puis clique sur « Envoyer ».
2. Le serveur vérifie (voir « Protections ») : si c'est refusé, le lecteur voit un message d'erreur ; sinon le
   commentaire est enregistré avec le statut **en attente**. Il n'apparaît pas sur la page.
3. Dans les 15 minutes, vous recevez un **e-mail de GitHub** (voir « Être prévenu »).
4. Vous ouvrez la **page de modération**, vous relisez, vous cliquez sur *Publier*, *Refuser* ou *Supprimer*.
5. Un commentaire publié s'affiche tout de suite sous l'article, pour tout le monde.

## Où est la clé de modération ?

Deux clés ont été créées. Elles sont **uniquement sur votre ordinateur**, dans ce dossier (ignoré par git, donc jamais
publié) :

```
C:\Users\alexi\OneDrive\Documents\GitHub\latortuequipense\commentaires\secrets\
    cle-moderation-tortue.txt        ← la vôtre : modère La Tortue ET Expression
    cle-moderation-expression.txt    ← à donner à la personne qui gère Expression : modère Expression seulement
    sel-ip.txt                       ← technique (anti-spam), à ne jamais partager
```

Pour utiliser la vôtre : ouvrez `https://latortuequipense.fr/moderation.html`, collez le contenu de
`cle-moderation-tortue.txt` dans le champ, cochez « Se souvenir sur cet appareil » si vous le voulez, puis
« Se connecter ». Pour copier la clé sans l'afficher, dans PowerShell :

```powershell
Get-Content "C:\Users\alexi\OneDrive\Documents\GitHub\latortuequipense\commentaires\secrets\cle-moderation-tortue.txt" -Raw | Set-Clipboard
```

La page est aussi liée depuis l'administration (menu « Modération des commentaires »). Pour la modération sur
téléphone, enregistrez la clé dans votre gestionnaire de mots de passe : ne l'envoyez jamais par message.

**Séparation des rôles.** Avec la clé Expression, on ne voit, ne publie, ne refuse et ne supprime que les commentaires
d'Expression ; pour les autres, le serveur répond « introuvable ». La clé La Tortue gère les deux. Cette séparation vaut
pour les commentaires seulement : l'administration du site (articles, etc.) repose sur le jeton GitHub, qui donne accès
à tout le dépôt et ne peut pas être limité par rôle.

## Être prévenu

Un robot GitHub (`.github/workflows/prevenir-moderation.yml`) regarde toutes les 15 minutes combien de commentaires
attendent (le Worker donne seulement des **nombres**, via `/api/commentaires/attente`).

- Premiers commentaires en attente → il ouvre l'alerte **« Commentaires à modérer (N) »** dans l'onglet *Issues* du dépôt,
  vous y mentionne et vous l'assigne : GitHub vous envoie un e-mail.
- D'autres commentaires arrivent → un message est ajouté à l'alerte : nouvel e-mail.
- Vous relisez tout → l'alerte se ferme toute seule. Rien n'est à faire à la main.
- L'e-mail ne contient **aucun texte de lecteur**, seulement les nombres et le lien vers la page de modération.
- Les alertes sont publiques (le dépôt l'est) mais ne contiennent que ces nombres.

Les e-mails arrivent à l'adresse de votre compte GitHub (`qzethb`). S'ils n'arrivent pas : GitHub → Settings →
Notifications → vérifiez que les e-mails sont activés pour « Participating, @mentions and custom ». Le délai est de
15 minutes au plus (GitHub peut retarder les tâches planifiées de quelques minutes en période chargée).
**Limite :** la personne qui gère Expression n'est pas prévenue par ce moyen. Elle doit ouvrir la page de modération de
temps en temps.

## Protections (contre les scripts, les injections et les abus)

- **Affichage :** un commentaire n'est jamais interprété comme du HTML (toujours `textContent`). Même un texte piégé
  s'afficherait comme du texte. La base utilise des requêtes préparées (pas d'injection SQL).
- **Refusés à l'envoi :** balises et `javascript:`, pseudos réservés (admin, modérateur, rédaction, La Tortue,
  Expression… y compris variantes avec lettres semblables ou caractères invisibles), pseudos sans lettres,
  caractères invisibles et accents empilés (nettoyés), plus de 2 liens (domaines nus et e-mails compris), aucun lien dans
  le pseudo, doublons sur une même page, textes autres que du texte, corps non JSON ou de plus de 16 Ko.
- **Anti-robots :** champ piège invisible, délai minimal de 3 s sur le formulaire, 3 envois par 10 minutes et 10 par jour
  par adresse (empreinte salée de l'IP gardée 24 h au plus, jamais l'IP), 60 commentaires en attente par page et 400 au
  total, 300 par page au maximum.
- **Modération :** clé de 64 caractères comparée en temps constant, origine du site exigée pour les décisions, réponses
  du Worker avec en-têtes de sécurité, la page de modération a sa propre politique de sécurité stricte.
- **Vie privée :** pas d'e-mail demandé, aucun texte de commentaire dans les journaux. La page de confidentialité
  (rubrique « Commentaires ») et les mentions légales décrivent tout cela.

## Opérations courantes

| Je veux… | Comment |
|---|---|
| Relire / publier / refuser / supprimer | Page de modération (onglets « À modérer », « Publiés », « Refusés ») |
| Supprimer un commentaire à la demande de son auteur | Même page : « Supprimer » (définitif) |
| Sauvegarder les commentaires | `cd commentaires` puis `npx wrangler d1 export tortue-commentaires --remote --output sauvegarde.sql` |
| Changer une clé (perdue, divulguée) | Voir ci-dessous |
| Tester le code | `cd commentaires` puis `npm test` (35 tests) |
| Redéployer le Worker | `cd commentaires` puis `npx wrangler deploy` |

**Changer une clé de modération** (exemple pour la clé La Tortue ; même chose avec `ADMIN_EXPRESSION_TOKEN`) :

```powershell
cd C:\Users\alexi\OneDrive\Documents\GitHub\latortuequipense\commentaires
node -e "require('fs').writeFileSync('secrets/cle-moderation-tortue.txt', require('crypto').randomBytes(32).toString('hex'))"
Get-Content secrets\cle-moderation-tortue.txt -Raw | npx wrangler secret put ADMIN_TORTUE_TOKEN
```

L'ancienne clé cesse de marcher dans la minute. Une clé doit toujours faire au moins 24 caractères, sinon le Worker la
refuse.

## Fichiers

| Fichier | Rôle |
|---|---|
| `worker.js` | Le serveur (règles, modération, compteur) |
| `schema.sql` | Les deux tables de la base D1 |
| `wrangler.toml` | Réglages Cloudflare (route `latortuequipense.fr/api/commentaires/*`) |
| `tests/` | Tests automatiques |
| `secrets/` | Vos clés (hors dépôt ; ne pas partager ; attention, le dossier est synchronisé par OneDrive) |
| `../commentaires.js` | Affichage et formulaire sous les articles et critiques |
| `../expression/commentaires-expression.js` | Bouton et fenêtre « Commentaires » dans Expression |
| `../moderation.html` / `.js` / `.css` | La page de modération |
| `../scripts/prevenir-moderation*.mjs` et `../.github/workflows/prevenir-moderation.yml` | La prévenance par e-mail |

## Limites gratuites à connaître

Cloudflare Workers : 100 000 requêtes par jour. D1 : 100 000 écritures et 5 millions de lectures par jour. Très au-delà
de l'usage d'un journal. Si un jour le site est attaqué par des robots, une règle de limitation dans le tableau de bord
Cloudflare (Sécurité → WAF → Règles de limitation) sur `/api/commentaires/ajouter` ajouterait une protection de plus.

## Les notifications « push » (téléphone)

Elles sont **actives** : les lecteurs peuvent s'abonner avec « Activer les notifications » (pied de page du site, page
Newsletter) ou avec « Notifications » dans le menu d'Expression. Chaque application a son propre canal : les lecteurs de
La Tortue ne reçoivent que La Tortue, ceux d'Expression que Expression. Sans abonné, rien n'est envoyé. Ces notifications
annoncent les publications aux **lecteurs** ; elles n'ont aucun rapport avec l'alerte e-mail de modération ci-dessus.
Détails : `../notifications/README.md`.
