# STRIPE-1 — passage en réel, sans l'ouvrir (branche `orso/stripe-reel`)

**Décision par défaut, SEPA** : l'accès s'ouvre dès le mandat accepté (« Prélèvement en cours »). Premier prélèvement refusé : tout revient comme avant ; les suivants n'ouvrent rien avant l'encaissement. Écarté : attendre l'encaissement, conseillé par Stripe mais plusieurs jours de blocage.

## Fait
- [x] Clé réelle seulement avec `VERCEL_ENV=production` ; interrupteur `STRIPE_CHECKOUT`, nouveaux abonnements seulement
- [x] `billing.mode` à côté des identifiants (absent = test) ; `livemode` contrôlé ; un serveur de test ne touche pas à un abonnement réel
- [x] Webhook : état relu chez Stripe à chaque événement (rejeu et désordre sans effet)
- [x] Double paiement refusé d'après Stripe ; anciennes pages de paiement fermées
- [x] `npm run stripe:sync -- --live`, `docs/OPERATIONS.md`, `.env.example`, écrans gérant et super-admin
- [x] Contre-vérification : 12 défauts, 11 corrigés et testés, le n° 3 (abonnés de test) traité par une étape du mode d'emploi

## Autres décisions
- Contestation : alerte à l'équipe, pas de coupure automatique.
- Changement d'offre refusé tant que rien n'est encaissé.
- Deux abonnements : le payé l'emporte, l'équipe est alertée.
- `resolveApiError` rend aussi les messages 502 et 503 des règles métier (avant : « Erreur interne »).

## Documentation Stripe
Lue par la recherche web, `docs.stripe.com` étant bloqué ici, et par les types du paquet 23.4 : [abonnement SEPA](https://docs.stripe.com/billing/subscriptions/sepa-debit), [abonnements](https://docs.stripe.com/billing/subscriptions/overview), [SEPA et contestations](https://docs.stripe.com/payments/sepa-debit), [exécution des commandes](https://docs.stripe.com/checkout/fulfillment), [moyens de paiement](https://docs.stripe.com/payments/payment-methods/integration-options), [clés restreintes](https://docs.stripe.com/keys/restricted-api-keys).

## Vérifications
`npm run check` sortie 0 (1 098 tests : 1 096 réussis, 0 échec, 1 ignoré, 1 « todo » ancien) ; `npm run build` sortie 0, variables factices ; recherche de secrets et `git diff --check` propres ; clé collée dans un terminal simulé : jamais affichée.

## Pas vérifié
- Aucun appel à Stripe : SEPA réel ou de test, `allowed_payment_method_types`, droits exacts de la clé restreinte, noms des menus.
- Écrans non cliqués ; PostgreSQL non utilisé.

## À faire sur le Mac (mode test d'abord)
1. `npm run stripe:sync`, SEPA activé dans le compte de test, les 3 événements ajoutés au webhook de test (`async_payment_succeeded`, `async_payment_failed`, `charge.dispute.created`).
2. Payer par carte, puis avec les IBAN de test « réussi » et « refusé » ; ouvrir le portail ; regarder l'écran Abonnement (clair, sombre, 390 px).
3. Suivre `docs/OPERATIONS.md`, « Paiement réel des abonnements ». **Étape 6 : annuler les abonnements de test avant de changer la clé**, sinon ces entreprises gardent un accès gratuit.

## Demandé dans un fichier réservé
`src/domains/data-lifecycle/company-erasure.service.ts`, `erasureBlocker`, avant le contrôle `SUBSCRIPTION_OPEN` : si `billing.mode !== "live"`, rendre un nouveau blocage `SUBSCRIPTION_TEST` (à ajouter à `ErasureBlocker`). Sans cela, un abonnement de test résilié mènerait à la suppression des données. Suppression coupée aujourd'hui ; à faire avant `COMPANY_DATA_ERASURE=on`.

## Erreurs et leçons
- Ma première version jugeait « payé » un abonnement `active` : faux en SEPA. Il faut regarder la facture.
- Remplacer un prix lui retire sa clé de recherche : les abonnés en cours auraient perdu leurs options. Défaut antérieur, trouvé par la contre-vérification.
- « Remettre comme avant » doit prévoir un geste de l'équipe entre-temps.
- Ne pas lancer check et build ensemble : le build réécrit `.next/types`.
