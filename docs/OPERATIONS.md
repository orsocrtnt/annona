# Exploitation locale et dépannage

État de référence : 16 octobre 2026.

## Prérequis

- Node.js 22.18 (fixé par `.nvmrc`, `engines` de `package.json` et la CI ; `nvm use`). Une autre version provoque seulement un avertissement npm (`engine-strict` désactivé). Régler aussi « Node.js Version » sur 22.x dans les réglages du projet Vercel ;
- npm 10 ;
- Git ;
- Chrome ou Chromium pour Playwright ;
- accès à un projet Supabase/PostgreSQL de développement pour les parcours authentifiés.

## Installation

```bash
npm ci
cp .env.example .env.local
npm run check
```

Créer `.env.local` seulement s'il n'existe pas. `npm ci` utilise le lockfile et le script `postinstall` génère le client Prisma. `npm run check` ne doit appeler ni la base ni les fournisseurs externes.

## Variables

### Obligatoires pour l'application authentifiée

- `NEXT_PUBLIC_APP_URL` : origine exacte utilisée par les liens ;
- `NEXT_PUBLIC_SUPABASE_URL` et `NEXT_PUBLIC_SUPABASE_ANON_KEY` : client Auth ;
- `SUPABASE_SERVICE_ROLE_KEY` : opérations administratives serveur ;
- `DATABASE_URL` : runtime Prisma ;
- `DIRECT_URL` : opérations directes de schéma ;
- `CRON_SECRET` : secret partagé pour les deux routes cron.
- `OPS_HEALTH_SECRET` : accès distinct au diagnostic profond `/api/health?deep=1`.
- `CONTACT_HMAC_SECRET` : secret des empreintes anti-abus (échecs de connexion) ; repli sur `SUPABASE_SERVICE_ROLE_KEY` s'il est absent. Le changer remet seulement les compteurs à zéro.

### Optionnelles

- `AUTH_EMAIL_LINKS_ENABLED=true` seulement après configuration complète décrite dans `AUTH_EMAIL_SETUP.md` ;
- `RESEND_API_KEY`, `MAIL_FROM` ou `EMAIL_FROM` pour les notifications e-mail ;
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CHECKOUT` (interrupteur des nouveaux abonnements : `on` ou `off` ; vide = fermé sur le site en production, même avec une clé de test, et ouvert ailleurs) et `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (pas encore utilisée par le code) pour le paiement de l'abonnement (STRIPE-1). Clé de test partout ; clé réelle acceptée seulement si `VERCEL_ENV=production`. Voir « Paiement réel des abonnements » ;
- `OPS_ALERT_RECIPIENT` pour recevoir les alertes par e-mail, une fois par jour et par type de panne (vide : `EMAIL_TEST_RECIPIENT`, sinon aucun e-mail) ;
- `OPS_ALERT_WEBHOOK_URL` et `OPS_ALERT_WEBHOOK_TOKEN` pour le canal d'incident générique ;
- variables `NEXT_PUBLIC_MAP_*` et `GEOCODING_URL` pour remplacer les fournisseurs d'essai ; `DRIVE_ROUTE_IGN_URL` (recommandé : `https://data.geopf.fr/navigation/itineraire`) ou `DRIVE_ROUTE_OSRM_URL` (OSRM privé) pour les itinéraires, calculés par le serveur seulement ;
- `DATABASE_CONNECTION_LIMIT` et `DATABASE_CONNECTION_MODE` pour le pool ;
- `E2E_BASE_URL`, `E2E_SKIP_WEB_SERVER` et `PLAYWRIGHT_CHANNEL` pour Playwright.

Les valeurs publiques `NEXT_PUBLIC_*` sont intégrées au build. Changer une de ces valeurs exige un nouveau build.

La cible locale actuelle est réservée aux données fictives. Elle ne vaut ni préproduction ni production. La matrice des trois cibles, les variables à rendre distinctes et les vérifications avant activation se trouvent dans `operations/env1/README.md`. L'inventaire sans valeur sensible se relance avec `npm run audit:env1`.

## Lancer et vérifier

```bash
npm run dev -- --hostname 127.0.0.1 --port 3106
```

Ouvrir `http://127.0.0.1:3106/login`. Pour la production locale : arrêter le serveur de développement, puis lancer `npm run build` et `npm start`.

```bash
npm run check
```

Pour les parcours navigateur (`npm run test:e2e`), installer Chromium avec `npx playwright install chromium` si aucun navigateur compatible n'est disponible.

## Mise à jour de la TODO partagée

`npm run todo:progress` recalcule la jauge depuis les cases principales de `TODO.md` et synchronise `outputs/TODO-Annona-vente.md`. Ce calcul s'exécute aussi avant `npm run docs:verify`. Le pourcentage compte les tâches terminées sans pondérer leur taille ; il ne mesure pas la préparation commerciale du produit.

Les anciens chemins de partage externes sont obsolètes. La commande de progression et les contrôles de documentation ne lisent ni n'écrivent hors du dépôt.

La lecture courante se fait exclusivement dans ce Markdown du dépôt. Après modification, le fichier est committé sur `base`, sans push sauf demande explicite (`AGENTS.md`). Règle : `.cursor/rules/contexte-markdown.mdc`.

## Tâches planifiées

- `/api/cron/lock-orders` (LOCK-1) verrouille chaque date dont l'heure limite est passée et pas encore traitée (aujourd'hui et demain, fuseau de l'entreprise) : commandes récurrentes générées (RG-04), commandes validées verrouillées, prix figés (RG-05), tournées brouillon par créneau (RG-09). Idempotente. Appelée toutes les 10 minutes par `.github/workflows/cron-lock-orders.yml` et deux fois par jour, à 15 h 05 et 16 h 05 UTC, par `vercel.json` (filet : 17 h 05 à Paris en été comme en hiver ; le passage d’avant l’heure limite ne fait rien). Les écrans boulanger (`/bakery`) et commandes (`/dashboard/orders`) verrouillent aussi la date à l'ouverture si l'heure limite est passée : un cron en retard ne bloque pas la production. Hors production, `?now=<ISO>` simule l'heure pour la recette locale.
- `/api/cron/order-reminders` (NOTIF-1, NOT-01) met en file le rappel des clients sans commande ni récurrente active pour le lendemain, `reminderLeadMinutes` avant l'heure limite de chaque entreprise ; une tâche par compte, client et date (idempotente), rien après l'heure limite. Appelée par le même workflow que le verrouillage (`.github/workflows/cron-lock-orders.yml`, toutes les 10 minutes). Hors production, `?now=<ISO>` simule l'heure. Confirmations (NOT-02, regroupées : au plus une toutes les 5 minutes par commande) et « livreur en approche » (NOT-03) partent de la file `OperationJob` ; `/api/cron/operations` reprend celles qui échouent ou sont différées.
- `/api/cron/recurring-orders` et `/api/cron/billing` n'existent plus depuis NET-1 (la génération des récurrentes est faite par `/api/cron/lock-orders`) ; `cron-daily.yml` les appelle encore, à retirer.
- `/api/cron/data-retention` (STRIPE-1, ENF-04), chaque jour à 6 h 40 UTC (Vercel) : données des abonnements terminés et des essais finis sans offre. **Coupée tant que `COMPANY_DATA_ERASURE` ne vaut pas `on`** : elle signale alors seulement les entreprises arrivées à terme. Activée : avis au gérant 30 puis 7 jours avant, puis suppression trois mois après la fin, une entreprise par passage. Détail : `docs/operations/data02/README.md`.
- `/api/cron/operations` reprend les notifications et factures différées ; appelée toutes les 5 minutes par GitHub Actions (voir ci-dessous), non déclarée dans `vercel.json` car l'offre Vercel Hobby n'autorise qu'un cron par jour.

Les effets différés (notifications, factures) sont lancés après la réponse HTTP par `after()` de Next.js (`src/lib/operations/after-response.ts`) pour que Vercel ne gèle pas la fonction avant la fin ; hors requête (tests, scripts) la tâche est lancée directement. Le filet cron reprend ce qui resterait en `PENDING`.

Les routes cron attendent `Authorization: Bearer <CRON_SECRET>`. Vérifier que l'hébergement choisi autorise cette cadence. Une tâche opérationnelle en échec est visible dans le dispatch et peut être relancée par un utilisateur autorisé.

### Relais des tâches de fond (Supabase, depuis le 2 novembre 2026)

GitHub espace ses lancements planifiés (4 à 7 heures constatées). Le rythme de 5 minutes est donc porté par la tâche pg_cron `annona-operations-relay` de `annona-preproduction` : elle appelle `/api/cron/operations` avec `pg_net` (fire-and-forget, 70 s au plus), l'URL `ops03b_app_url` et le secret `relay_cron_secret` du coffre Supabase, égal au `CRON_SECRET` du déploiement. Tant que ce secret manque, la tâche ne fait rien. Il est à remettre à jour si `CRON_SECRET` change. Réponses : `net._http_response` (conservées peu de temps). Le workflow GitHub ci-dessous reste un filet de secours.

Pour copier le secret sans l'afficher (depuis la racine du dépôt) :

```bash
sh scripts/ops03b/copy-relay-secret.sh
```

La source est `.env.preproduction.local` : `vercel env pull` ne rend pas les variables « sensibles » de Vercel (il écrit `[SENSITIVE]`), l'ancienne commande ne pouvait donc pas fonctionner. Si `CRON_SECRET` change sur Vercel, mettre la même valeur dans ce fichier puis relancer la commande. Fait le 3 novembre 2026.

Le script refuse toute autre base que la préproduction et affiche seulement un bilan, qui doit contenir `"stored":true`.

### Planificateur des tâches de fond (GitHub Actions)

Workflow : `.github/workflows/cron-operations.yml` (`*/5 * * * *`, lancement manuel possible via « Run workflow »). Il appelle `GET <PREPROD_BASE_URL>/api/cron/operations` avec `Authorization: Bearer <PREPROD_CRON_SECRET>`.

Actions du propriétaire (aucune valeur n'est versionnée) :

1. Créer l'environnement GitHub `preproduction` (Settings > Environments ; nom historique, il sert au site Annona en ligne).
2. Y ajouter les secrets :
   - `PREPROD_BASE_URL` : origine HTTPS du site Annona en ligne, sans chemin (aujourd'hui `https://annona-gray.vercel.app`) ;
   - `PREPROD_CRON_SECRET` : la valeur de `CRON_SECRET` du projet Vercel Annona (celle qu'envoient déjà les crons de `vercel.json`) ;
   - `VERCEL_AUTOMATION_BYPASS_SECRET` : requis si la Protection des déploiements Vercel est active sur l'adresse visée (ce n'est pas le cas de `annona-gray.vercel.app`, public). Le créer dans Vercel (Settings > Deployment Protection > Protection Bypass for Automation) ; il est envoyé dans l'en-tête `x-vercel-protection-bypass`. Laisser vide si la protection est désactivée.
3. GitHub n'exécute les workflows planifiés que depuis la branche par défaut du dépôt (`base`). Les trois `cron-*.yml` ont été désactivés à la main le 8 novembre 2026 faute de secrets : une fois les secrets posés, les réactiver (`gh workflow enable cron-lock-orders.yml`, puis `cron-operations.yml` et `cron-daily.yml`) et lancer chacun une fois à la main pour vérifier le HTTP 200 (AUDIT-MVP, 30 novembre 2026).

Attention : dans Settings > Environments > `preproduction`, ne PAS restreindre « Deployment branches » : les exécutions planifiées partent de la branche par défaut (`base`) et seraient bloquées. Laisser « All branches » (ou inclure `base`).

Durée : la route déclare `maxDuration = 60` s (un lot de 50 tâches) et le workflow utilise `curl --max-time 70`, sans `--retry` (curl relancerait sur HTTP 500/503, or 503 signale un échec réel ; le passage suivant a lieu 5 minutes plus tard). Garder `--max-time` supérieur ou égal à `maxDuration` (test `operations-health`).

Le workflow échoue avec une annotation explicite si `PREPROD_BASE_URL` ou `PREPROD_CRON_SECRET` manque ou si l'URL n'est pas en HTTPS. Il échoue aussi si la route répond autre chose que 200 : 401 = secret faux, 503 = tâches épuisées ou en retard, page de connexion Vercel = bypass manquant. Un échec envoie le courriel de notification GitHub Actions habituel : c'est l'alerte de base, sans service externe.

Alertes : en plus du journal et du webhook d'incident existant, la route signale (`operation-jobs-overdue`, 503) toute tâche `PENDING` en retard de plus de 15 minutes après son passage, et (`operation-jobs-terminal-failure`) toute tâche en échec définitif.

Procédure de vérification :

1. Déclencher le workflow à la main et vérifier « HTTP 200 » et le corps `{"data":{...},"success":true}` dans le journal.
2. Après un passage planifié, contrôler dans l'onglet Actions qu'une exécution toutes les 5 minutes environ apparaît (GitHub peut retarder les crons de quelques minutes).
3. Contrôle de bout en bout : passer une livraison en « Livrée » (notification client) et vérifier que la tâche passe à `SUCCEEDED` (page admin des tâches) ; `/api/health?deep=1` ne doit plus signaler de file `degraded`.
4. Les migrations d'index (`20261028090000_fk_indexes`) sont à appliquer séparément, après accord du propriétaire. Cette migration crée les index avec `CREATE INDEX IF NOT EXISTS` (non concurrent, verrou d'écriture le temps de la création) : acceptable sur une base de développement aux tables petites. En production avec un volume réel, créer ces index en `CREATE INDEX CONCURRENTLY IF NOT EXISTS`, hors transaction (une instruction par exécution, hors `prisma migrate deploy` en bloc).

Le retard comprend les tâches `PENDING` dont l'échéance a plus de 15 minutes et les tâches `PROCESSING` dont le bail a expiré depuis plus de 15 minutes sans reprise. Un échec terminal et un retard simultanés émettent deux incidents distincts.

## Paiement réel des abonnements (Stripe, STRIPE-1)

Pour Orso. Les étapes 1 à 6 préparent tout **sans rien ouvrir** : tant que `STRIPE_CHECKOUT` ne vaut pas `on`, personne ne peut s'abonner pour de vrai. L'étape 8 attend l'essai réel de l'étape 7 et le feu vert d'Orso.

Le libellé exact des menus Stripe peut changer : chercher le nom en gras dans la barre de recherche de Stripe.

### 1. Créer le compte séparé

1. Dans Stripe, en haut à gauche : **Nouveau compte**, nommé « Annona ». Pas le compte de TutelLiv, qui garde seulement les essais.
2. **Activer le compte** : micro-entreprise, SIRET, pièce d'identité, IBAN, site `https://annona.pro`. Attendre que les paiements soient autorisés.
3. Activer la double authentification.
4. **Informations publiques** : nom « Annona », libellé sur les relevés bancaires `ANNONA`, e-mail `contact@annona.pro`.

### 2. Moyens de paiement et relances

1. **Paramètres › Moyens de paiement** : activer **Cartes** et **Prélèvement SEPA**. L'application ne propose que ces deux-là, et seulement s'ils sont activés.
2. **Facturation › Recouvrement des revenus › Nouvelles tentatives** : activer les relances des cartes et celles des **prélèvements** (2 au plus pour le SEPA).
3. Même page, après la dernière relance : **annuler l'abonnement**. Important : avec « laisser en retard », un client qui ne paie plus garderait ses fonctions sans fin.
4. **E-mails aux clients** : activer l'envoi des factures et des échecs de paiement.

### 3. Créer le catalogue (sur le Mac)

**Fait le 30 décembre 2026** (6 produits, 18 prix, 1 portail). À refaire seulement si un prix ou une option change. Lancer la commande d'abord, copier la clé ensuite.

```bash
npm run stripe:sync -- --live
```

Créer d'abord une clé temporaire dans Développeurs › Clés API, avec quatre droits : Products, Prices et Customer Portal en écriture, Tax Rates en lecture. Ce lien ouvre le formulaire déjà rempli, sans créer la clé : [clé du catalogue](https://dashboard.stripe.com/acct_1Us6joCrf485sj01/apikeys/create?name=Catalogue%20Annona%20(temporaire)&permissions%5B%5D=rak_product_write&permissions%5B%5D=rak_plan_write&permissions%5B%5D=rak_customer_portal_write&permissions%5B%5D=rak_tax_rate_read). Le script refuse toute clé d'un autre compte que celui d'Annona. La supprimer une fois le catalogue créé. La coller quand le terminal la demande : elle ne s'affiche pas et n'est écrite nulle part. Ne jamais la mettre dans la commande ni dans `.env.local`. Vérifier le nom du compte affiché, lire la liste (6 produits, 18 prix, 1 portail), puis taper `oui`. Relancer la commande doit répondre « Catalogue déjà à jour ».

### 4. Clé restreinte pour le site

Développeurs › Clés API › **Créer une clé**, nommée « Site Annona ». Ce lien ouvre le formulaire déjà rempli, sans créer la clé : [clé du site](https://dashboard.stripe.com/acct_1Us6joCrf485sj01/apikeys/create?name=Site%20Annona&permissions%5B%5D=rak_customer_write&permissions%5B%5D=rak_checkout_session_write&permissions%5B%5D=rak_subscription_write&permissions%5B%5D=rak_invoice_write&permissions%5B%5D=rak_payment_intent_read&permissions%5B%5D=rak_plan_read&permissions%5B%5D=rak_customer_portal_write). La clé ne s'affiche qu'une fois : la créer au moment de la poser sur Vercel. Tout laisser sur « Aucun », sauf :

| Ressource | Droit | Pourquoi |
|---|---|---|
| Customers (clients) | Écriture | créer le client |
| Checkout Sessions | Écriture | ouvrir et fermer la page de paiement |
| Subscriptions (abonnements) | Écriture | lire, changer d'offre, annuler un abonnement jamais payé |
| Invoices (factures) | Écriture | savoir si une facture est payée, annuler celle d'un abonnement jamais payé |
| PaymentIntents | Lecture | savoir si un prélèvement est en cours ou refusé |
| Prices (prix) | Lecture | retrouver les prix du catalogue |
| Customer portal (portail) | Écriture | ouvrir le portail client |

Si TVA un jour (`subscription-vat.ts`) : ajouter Tax Rates en lecture. S'il manque un droit, l'écran répond « Le service de paiement ne répond pas » et Stripe › Développeurs › Journaux dit lequel ajouter.

### 5. Webhook

**Fait le 30 décembre 2026** (« Site Annona ») ; il reste à copier son secret à l'étape 6.

Développeurs › **Webhooks** › Ajouter une destination, dans le compte réel :

- adresse : `https://annona.pro/api/billing/webhook` ;
- version d'API : `2026-12-16.endive` (celle du paquet `stripe` du code ; à revoir si ce paquet change de version) ;
- événements : `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.dispute.created`.

Garder le **secret de signature** (`whsec_…`) pour l'étape 6. Désactiver ensuite l'ancien webhook de test qui vise le site en ligne : avec le nouveau secret, il serait refusé.

### 6. Fermer les abonnements de test, puis variables sur Vercel

**Avant de changer la clé**, dans l'environnement de test de Stripe : annuler tous les abonnements encore actifs. Le webhook de test passe alors ces entreprises en lecture seule. Après le changement de clé, une entreprise « payée » avec une carte de test garderait ses fonctions sans jamais payer. Contrôle, en lecture seule, dans l'éditeur SQL de Supabase :

```sql
select id, name, status from companies
where settings->'plan'->'billing'->>'source' = 'stripe'
  and coalesce(settings->'plan'->'billing'->>'mode', 'test') = 'test'
  and settings->'plan'->'billing'->>'endedAt' is null;
```

La liste doit être vide, ou ne contenir que des entreprises à garder ouvertes volontairement.


À faire côte à côte : Orso a le compte Stripe, Théo l'accès à Vercel. La clé et le secret ne passent jamais par un message.

Environnement **Production** seulement, type « Sensitive » :

| Variable | Valeur |
|---|---|
| `STRIPE_SECRET_KEY` | la clé restreinte de l'étape 4 |
| `STRIPE_WEBHOOK_SECRET` | le secret de l'étape 5, lu sur la page du webhook « Site Annona » du compte réel ; pas celui de `stripe listen` ni de l'ancien webhook de test (erreur du 22 décembre : tous les envois de Stripe refusés) |
| `STRIPE_CHECKOUT` | `off` |

Remettre le site en ligne (une variable ne compte qu'après un nouveau déploiement). Dans Paramètres › Abonnement, l'écran doit dire « Le paiement en ligne n'est pas encore ouvert ». Une clé réelle posée ailleurs qu'en Production est refusée par le code.

Le poste de développement et les aperçus gardent la clé de test.

### 7. Essai réel, puis remboursement

1. Passer `STRIPE_CHECKOUT` à `on` et remettre en ligne, à une heure calme : l'ouverture vaut pour tout le monde.
2. Avec une entreprise à soi, payer l'offre la moins chère par carte. Vérifier : offre ouverte, « Abonnement payé en ligne », facture avec « TVA non applicable, art. 293 B du CGI », webhook « livré » chez Stripe.
3. Dans Stripe : **annuler l'abonnement immédiatement**, puis **rembourser** le paiement. Rembourser seul ne suffit pas : l'abonnement continuerait. L'entreprise passe en lecture seule.
4. Remettre `STRIPE_CHECKOUT` à `off` et redéployer si l'ouverture n'est pas encore décidée.
5. Le SEPA se vérifie d'abord en mode test, avec les IBAN de test de Stripe (réussi, refusé) ; un vrai prélèvement met plusieurs jours ouvrés.

### 8. Ouvrir

Après l'essai réel réussi et le feu vert d'Orso : `STRIPE_CHECKOUT` à `on`, redéployer, vérifier que « Payer en ligne » apparaît.

### Refermer

`STRIPE_CHECKOUT` à `off`, redéployer. Plus aucun **nouvel** abonnement ; les abonnés continuent de payer, de changer d'offre, d'ouvrir leur portail et de résilier. **Ne jamais retirer la clé ni le secret du webhook, ni remettre la clé de test**, tant qu'un client paie : ses paiements et sa résiliation ne seraient plus suivis. Une page de paiement déjà ouverte reste payable 24 heures au plus.

### Ce que fait l'application

- **Prélèvement SEPA** : l'offre s'ouvre dès le mandat accepté, avec « Prélèvement en cours ». Si ce premier prélèvement échoue, tout revient comme avant et l'offre est à reprendre ; les suivants n'ouvrent plus rien avant l'encaissement.
- **Renouvellement refusé** : bandeau au gérant, aucune coupure pendant les relances ; lecture seule quand Stripe annule l'abonnement.
- **Contestation** : un client peut faire reprendre un prélèvement par sa banque pendant 8 semaines, sans motif et sans recours. L'application ne coupe rien seule : elle alerte l'équipe (`OPS_ALERT_RECIPIENT`). Sans accord avec le client, annuler l'abonnement dans Stripe.
- **Deux abonnements pour la même entreprise** : empêché avant le paiement. Si cela arrive quand même, l'équipe est alertée, avec l'abonnement gardé et celui en trop : résilier et rembourser ce dernier.
- **Annuler un abonnement pendant un prélèvement** : la banque peut encore l'encaisser. L'équipe est alors alertée : rembourser.
- **Test et réel** : les identifiants de test ne sont jamais utilisés en réel. Une entreprise payée avec une carte de test garde son offre, marquée « Abonnement de test » sur sa fiche super-admin, tant que cet abonnement n'est pas annulé en mode test (étape 6).

## Santé et incidents

`/api/health` est une sonde publique minimale. `/api/health?deep=1` exige `OPS_HEALTH_SECRET` et contrôle base, preuves privées et files sans exposer de donnée métier. Une dépendance indisponible ou une file bloquée renvoie `503`. Le protocole d'alerte, de diagnostic et de reprise est décrit dans `operations/ops03b/README.md`.

Le webhook d'incident est facultatif en local. Avant vente, le configurer sur une préproduction distincte, simuler une panne et vérifier la réception effective ; les tests simulés du dépôt ne valident pas l'exploitation réelle.

## Dépannage

### Le démarrage s'arrête pendant Prisma

`npm run dev` vérifie l'empreinte de `schema.prisma` et régénère le client. Corriger l'erreur de génération puis relancer. Ne pas utiliser `db:push` pour résoudre automatiquement un écart de schéma.

### Erreurs Prisma P1001 ou P1017

Vérifier l'accès réseau, la validité de `DATABASE_URL`, le mode/port du pooler et la limite de connexions. P1017 signifie qu'une connexion a été fermée ; confirmer la disponibilité de Supabase avant de changer le code. Ne jamais inclure l'URL dans un rapport.

### Réponses 401 ou 403

401 indique généralement une session absente ou invalide. 403 indique un rôle ou une permission insuffisante. Vérifier le compte, son entreprise, leurs statuts et la persona démo avant de modifier les gardes.

Une mutation (`POST`, `PUT`, `PATCH`, `DELETE`) dont l'en-tête `Origin` ne correspond ni à l'hôte appelé ni à `NEXT_PUBLIC_APP_URL` reçoit 403 « Origine de la requête refusée. » dès le middleware ; le webhook Stripe et les crons en sont exemptés. Un compte Supabase sans profil en base n'est jamais provisionné à la connexion : seule l'inscription vérifiée (`SignupJourney`), la démo ou le back-office créent une entreprise.

### Réponse 429 à la connexion

Sur 15 minutes glissantes, `/api/auth/login` répond 429 avec `Retry-After` au-delà de 5 échecs pour un même couple e-mail + source, de 20 pour un e-mail toutes sources confondues ou de 30 pour une source. Compromis assumé : un tiers qui connaît une adresse ne peut verrouiller la victime que depuis sa propre source, ou par une attaque distribuée sur 20 essais ; la victime garde ses essais depuis la sienne. Sans adresse IP (ni `x-forwarded-for` ni `x-real-ip`), seule la limite par e-mail s'applique, pour ne pas créer de compteur global. Une connexion réussie remet à zéro les compteurs e-mail et e-mail + source, pas celui de la source. La limite repose sur la table `auth_login_failures` (migration `20261028180000_auth_login_failures`) : tant qu'elle n'est pas appliquée, la connexion reste permise et l'échec du contrôle est journalisé.

### Invitations ou récupération indisponibles

Le comportement est volontaire tant que `AUTH_EMAIL_LINKS_ENABLED` n'est pas activé. Suivre `AUTH_EMAIL_SETUP.md`; ne pas forcer le flag avec des modèles SMTP incomplets.

### Navigation lente en développement

Le premier accès compile la route et peut être nettement plus lent. Comparer avec un build de production et les budgets de `rapports/2026-10-15/perf01.md`. Une lenteur de base distante se distingue du temps de compilation dans les logs.

### Carte vide ou itinéraire indisponible

Vérifier l'accès au fournisseur, les plafonds de zoom et les variables publiques. L'application doit afficher un état dégradé sans inventer un trajet ni une durée. Voir `operations/map-providers.md`.

## Reprise et nettoyage

- Conserver les modifications Git locales ; ne pas utiliser `git reset` comme dépannage.
- Supprimer seulement les fixtures portant le marqueur du scénario qui les a créées.
- Ne jamais réinitialiser toute la base pour réparer un test.
- Vérifier le bloc `fixtureResidue` des preuves avant de conclure.
- Les photos de preuve utilisent un bucket privé ; le nettoyage doit traiter base et objet Storage correspondant.
- L'archive locale du code ne sauvegarde ni PostgreSQL ni Storage.

La sauvegarde/restauration du service reste à valider dans OPS-03A. En incident réel, préserver les journaux sans secrets, arrêter les écritures risquées, identifier l'environnement et utiliser la procédure du domaine concerné sous `docs/operations/`.

L'inventaire local en lecture seule se lance avec `npm run audit:ops03a`. La procédure complète, y compris la copie séparée des objets Storage et la restauration sur cible isolée, se trouve dans `operations/ops03a/README.md`.

## Publication

Le workflow `.github/workflows/ci.yml` exécute automatiquement les contrôles sans secret sur les demandes de fusion. Son job local installe depuis le lockfile, recherche les secrets accidentels, vérifie types/lint/tests/documentation/dépendances puis construit l'application avec des valeurs publiques factices sous le domaine réservé `.invalid`.

La recette connectée n'est disponible que par lancement manuel dans l'environnement GitHub protégé `preproduction`. Elle exige les secrets `PREPROD_*` décrits dans `operations/ci1/README.md`, crée uniquement les fixtures temporaires de TEST-2 et conserve ses trois preuves nettoyées si toute la recette réussit. Ne jamais relier ce job à la production.

Un build local réussi n'autorise aucun déploiement. Avant publication : ENV-1, DB-1, CI-1, OPS-03A/B et les décisions de V1-GO doivent être traitées selon leurs critères. Aucun push, migration ou déploiement n'est inclus dans ces instructions.

### Tâches quotidiennes sur annona.fr (GitHub Actions)

`annona.fr` tourne en préversion Vercel : les crons de `vercel.json` ne s'y exécutent pas. Le workflow `.github/workflows/cron-daily.yml` appelle chaque jour à 6 h UTC `/api/cron/recurring-orders` et `/api/cron/billing`, avec les secrets de l'environnement GitHub `preproduction`, et peut se lancer à la main avec « Run workflow ». Une fois une vraie production en place (AUDIT-0111, E2), revoir ce workflow pour éviter les doublons de planification.
