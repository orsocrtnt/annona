# CGU-1 : pages légales, conservation, dossier de relecture (29 décembre 2026)

Branche `orso/cgu-conservation`, partie de `base` (`159c4041`). La suppression reste coupée (`COMPANY_DATA_ERASURE` inchangé).

- [x] Identité : `contact@annona.pro`. Téléphone : une valeur, `phone` dans `legal-identity.ts`.
- [x] `/confidentialite` complète, sans bandeau. `/mentions-legales` garde le sien jusqu'au téléphone.
- [x] Essai sans offre : 3 mois, avis à 30 et 7 jours, blocages, tests.
- [x] CGV `2026-12-29`. CGU intactes, sans contradiction trouvée.
- [x] Dossier : `docs/legal/DOSSIER_RELECTURE_CGV.md`.

## Clauses des CGV (avant → après)
- **Art. 1** : ajout « Pour le joindre : contact@annona.pro. »
- **Art. 4** : « par le moyen de paiement enregistré chez Stripe » → « par carte bancaire ou, lorsqu'il est proposé, par prélèvement SEPA, avec le moyen de paiement enregistré chez Stripe ».
- **Art. 7** : « Après la fin d'un abonnement » → « Après la fin d'un abonnement ou d'un essai sans offre ».
- **Annexe, durée** : « Celle de l'abonnement » → « Celle de l'essai et de l'abonnement ».
- **Annexe, personnes** : ajout « particuliers qui passent une commande sur mesure ».
- **Annexe, données** : ajout « messages de support, journal des actions, nom, téléphone et demandes des particuliers (allergies comprises, si elles sont indiquées) ».

## Décisions prises
- Essai : 30 jours pleins après le premier avis réellement parti.
- Blocage 30 jours après tout début de paiement ou changement d'offre.
- Règles valables aussi pour les abonnements : chaque gérant actif doit être prévenu ; un avis périme après 30 jours ou si l'accès a été coupé puis rétabli (trace « Access » au journal).
- Sans facture, l'identité légale part aussi ; restent nom, logo et preuve d'acceptation.

## Vérifié
- `npm run check` : code 0, 1 090 tests, 1 088 réussis, 0 échec (1 ignoré, 1 « todo » anciens).
- `npm run build` : code 0. `git diff --check` propre.
- `test:erasure-db` : 6/6 sur un PostgreSQL local jetable, créé depuis le schéma Prisma, sans les contraintes des migrations : la CI doit confirmer.
- Contre-vérification en deux passes, défauts corrigés ; la dernière correction (gérant injoignable) n'a que son test.

## Non vérifié
Rendu navigateur, envoi réel des avis, suppression réelle chez Supabase (photos, comptes), relecture juridique.

## Sur le Mac
- Regarder les quatre pages et Paramètres › Abonnement avec un essai terminé (clair, sombre, 390 px).
- Envoyer le dossier seulement après la mise en ligne des CGV.
- `/confidentialite` promet une suppression qui attend ton activation.

## À changer dans les fichiers réservés
- `stripe-billing.service.ts` (`createCheckoutSession`) : accepter `incomplete_expired` comme `canceled`. Aujourd'hui, un premier paiement expiré empêche tout nouvel abonnement (409).
- `company-plan.service.ts` : une offre de l'équipe posée sur un essai au paiement échoué doit passer en `manual`.
- `docs/OPERATIONS.md` : le passage quotidien couvre aussi les essais.

## Reste ouvert (Orso)
Durée des e-mails reçus sur `contact@annona.pro` et de la preuve d'acceptation ; purge des factures à 10 ans ; téléphone des hébergeurs.

## Erreurs et leçons
Rejouer les passages jour après jour a révélé de fausses dates aux impayés et une suppression trop rapide après suspension.
