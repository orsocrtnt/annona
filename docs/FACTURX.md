# Factur-X — factures de livraison

État : 28 octobre 2026. Tranche préparatoire à l'obligation d'émission électronique des PME et microentreprises (1er septembre 2027). Décision produit : `docs/DECISIONS_PRODUIT_COMMERCIALES.md`, section « Facturation des prestations de livraison ».

Cette tranche **ne rend pas Annona conforme** et **n'en fait pas une plateforme agréée**. Elle produit un PDF Factur-X que la société de coursiers (ou son expert-comptable) peut déposer sur sa plateforme agréée, après validation par un outil officiel.

## 0. Factures par période (FACT-1, novembre 2026)

Depuis SCHEMA-1, une facture regroupe les commandes LIVRÉES d'un commerçant sur une période (CLI-10, ADM-10). Ce qui suit remplace, pour le modèle, le tableau « Modèle de facture existant » plus bas (écrit pour l'ancien produit : une facture par commande, lignes en JSON).

| Élément | Source | Règle |
|---|---|---|
| Période | `Invoice.periodType/periodStart/periodEnd` | jour, semaine ISO (lundi → dimanche), mois, année, selon `Merchant.billingPeriod` ; bornes en jours civils, « aujourd'hui » lu à Paris (`src/domains/invoice/billing-period.ts`) |
| Lignes | `InvoiceLine` | regroupées par produit, prix figé et taux ; quantité = **livrée** (RG-06), prix = `unitPriceFrozenCents` (RG-05) ; manquant total = pas de ligne (`invoice-builder.ts`) |
| TVA | `InvoiceLine.vatRateBasisPoints` | arrondie au centime par taux sur le cumul HT du taux, comme le Factur-X ; taux du produit au moment de la facture (la ligne de commande ne fige pas la TVA) |
| Numéro (BT-1) | `Invoice.number` + `reference` (`FAC-000001`) | `invoice_counters` dans la transaction de création : continu, sans trou, par entreprise |
| Émission (BT-2) | `Invoice.issuedAt` | |
| Échéance (BT-9) | `Invoice.dueDate` | jour d'émission (Paris) + `settings.billing.invoice.defaultDueDays` (30 par défaut), à midi |
| Règlements | `Payment` (montant, date, mode, `note` = référence) | statut calculé : à régler, partiellement réglée, réglée ; facture `PAID` au solde ; BT-113/BT-115 du Factur-X = total des règlements |
| Commandes incluses | `Order.invoiceId` | une seule facture par commande (rattachement conditionné `invoice_id IS NULL`) |

Génération (`invoice-generation.service.ts`) : bouton « Générer les factures » du back-office (périodicité + un jour de la période, un client facultatif) et cron `/api/cron/billing` (Vercel 6 h 10 UTC, GitHub Actions `cron-daily.yml` 6 h UTC) qui facture toutes les périodes terminées, retards compris. La transaction verrouille la ligne du commerçant (`FOR UPDATE`) avant de relire ses commandes : deux générations simultanées sont sérialisées, la seconde ne trouve plus rien et ne consomme aucun numéro (idempotence). Une livraison tardive d'une période déjà facturée donne une facture complémentaire.

Commande facturée : correction et annulation refusées (409, « Commande déjà facturée… une rectification passe par un avoir »). Choix le plus sûr : une facture émise n'est jamais modifiée ; aucun écran d'avoir à ce stade (le générateur sait produire un avoir 381).

Mentions légales (ENF-05, `invoice-legal.ts`) : le PDF de facture porte vendeur (raison sociale, adresse, SIREN, SIRET, TVA), acheteur, date, numéro, période, échéance, conditions de paiement, pénalités de retard, indemnité forfaitaire de 40 €, escompte, forme/capital/RCS. Rien n'est inventé : une mention absente des paramètres est omise et signalée à l'administrateur (liste et fiche facture, lien vers le champ dans Réglages › Facturation). Seules l'indemnité de 40 € (montant légal fixe) et l'échéance calculée sont produites par l'application.

Envoi (`invoice-email.service.ts`) : tâche durable `CLIENT_NOTIFICATION` de nature `INVOICE_EMAIL`, une par tentative (`client-notification:invoice-email:<facture>:<n>`), PDF en pièce jointe Resend, adresse de facturation du commerçant. Sans service d'e-mail configuré ou sans destinataire, la tâche se termine « ignorée » avec la cause : la fiche l'affiche et « Renvoyer » crée une nouvelle tentative. Relance des factures à régler : service existant (`invoice-reminder.service.ts`), bouton « Relancer ».

Portail (CLI-10) : factures dont la période commence dans le jour, la semaine, le mois ou l'année choisis, PDF de chaque facture et relevé PDF de la période (`statement-pdf.ts`). Export comptable CSV du back-office : une ligne par facture, HT et TVA par taux.

## 1. Cadrage

### Modèle de facture existant

| Élément | Source | Remarque |
|---|---|---|
| Numéro (BT-1) | `Invoice.reference` | unique |
| Date d'émission (BT-2) | `Invoice.createdAt` | pas de champ dédié |
| Échéance (BT-9) | `Invoice.dueDate` | nullable |
| Lignes | `Invoice.lineItems` (JSON) | `{label, amount, quantity, sourceType}` ; `amount` = prix unitaire HT |
| TVA | ligne `sourceType: "VAT"` libellée `TVA (x%)` | un seul taux par facture, calculé sur le sous-total HT, arrondi HALF_UP |
| Total TTC | `Invoice.amount` (Decimal 10,2) | somme des lignes, TVA comprise |
| Statut | `InvoiceStatus` | DRAFT, PENDING, PAID, OVERDUE, CANCELLED |
| Avoir, remise, devise | absents | EUR implicite ; pas d'avoir ni de remise dans le modèle |
| Vendeur | `Company` | `legalName`, `siren`, `siret`, `billingAddress/PostalCode/City`, `country`, `email` |
| Acheteur | `User` (rôle CLIENT) | prénom, nom, e-mail ; adresses de livraison `CustomerAddress` ; aucune identité légale |

### Profil retenu : EN 16931 (« Comfort »)

Les données du modèle suffisent pour EN 16931 dès que l'entreprise a saisi ses mentions légales : lignes détaillées, ventilation de TVA, conditions de paiement. BASIC n'apporterait rien (il exige aussi les lignes) et MINIMUM/BASIC WL ne sont pas des factures au sens fiscal. EXTENDED n'est pas nécessaire.

### Champs obligatoires et données manquantes

| Donnée | EN 16931 / mentions FR | Existant | Ajout |
|---|---|---|---|
| SIREN vendeur (BT-30) | requis par la réforme FR | `Company.siren` (saisi à l'inscription, facultatif) | saisie/édition back-office |
| TVA intracom. vendeur (BT-31) | BR-S-02 / BR-E-02 | absent | `settings.einvoicing.vatNumber` |
| Adresse vendeur (BG-5) | BR-08 / BR-09 | `billing*` + `country` | édition back-office |
| Forme, capital, RCS (BT-33) | mentions FR (Code de commerce) | absent | `settings.einvoicing` |
| Pénalités de retard (note PMD) | art. L441-9 C. com. | absent | `settings.einvoicing.latePenaltyText` (obligatoire) |
| Indemnité forfaitaire 40 € (note PMT) | art. D441-5 C. com. | absent | texte légal fixe |
| Escompte (note AAB) | art. L441-9 C. com. | absent | `settings.einvoicing.earlyPaymentDiscountText` |
| Conditions de paiement (BT-20) | BR-CO-25 | `dueDate` seulement | texte généré ou `paymentTermsText` |
| Moyen de paiement (BG-16) | facultatif ; BR-61 si virement | absent | IBAN/BIC facultatifs |
| Motif d'exonération (BT-120) | BR-E-10 | absent | `settings.einvoicing.vatExemptionReason` |
| Nom et adresse acheteur (BG-7, BG-8) | BR-07, BR-10, BR-11 | nom, adresse de livraison par défaut | identité de facturation du client |
| SIREN acheteur (BT-47) | requis par la réforme FR en B2B domestique | absent | identité de facturation du client (avertissement au téléchargement, bloquant à l'envoi) |

Choix technique : ces données vont dans le JSON `Company.settings.einvoicing` et `User.settings.invoiceIdentity`, validées par Zod, **sans migration**. Raison : une migration non appliquée ferait échouer toute requête Prisma sur `Company` dès la fusion du code. Une migration vers des colonnes dédiées reste possible plus tard.

## 2. Architecture

| Couche | Fichier | Rôle |
|---|---|---|
| Modèle | `src/domains/invoice/facturx/facturx.types.ts` | modèle sémantique EN 16931 typé (BT-/BG-) |
| Générateur | `src/domains/invoice/facturx/cii-generator.ts` | XML CII D16B pur, totaux en centimes entiers, contrôles BR- implémentables |
| Mapping | `src/domains/invoice/facturx/facturx-mapping.ts` | `Invoice` + `Company` + client → modèle ; refus actionnables |
| Isolation | `src/domains/invoice/facturx/facturx-scope.ts` | filtres Prisma imposant l'entreprise (et le client au portail) |
| PDF | `src/lib/pdf/facturx-pdf.ts`, `src/lib/pdf/srgb-icc.ts` | fichier associé `factur-x.xml`, XMP PDF/A-3 + extension `fx`, OutputIntent sRGB, `/ID` |
| Assemblage | `src/domains/invoice/facturx/facturx-document.ts` | mapping → XML → PDF classique → Factur-X ; réponse HTTP 200/422 |
| Base | `src/domains/invoice/facturx/facturx.service.ts` | chargement limité à l'entreprise, lecture/écriture des réglages JSON |
| Validation | `src/lib/validations/einvoicing.ts` | Zod : SIREN, SIRET préfixé, TVA FR = clé + SIREN, IBAN (clé 97), BIC |

Routes :

- `GET /api/invoices/[id]/pdf` (back-office, `invoices:read`, COMPANY_ADMIN ou MINI_ADMIN) : PDF classique ; `?format=facturx` : PDF Factur-X ;
- `GET /api/portal/invoices/[id]/pdf?format=facturx` (client propriétaire de la facture) ; sans paramètre, la route reste inchangée ;
- `GET/PATCH /api/company/einvoicing` (COMPANY_ADMIN uniquement) : identité légale (colonnes `Company`) et mentions (`settings.einvoicing`) ;
- `GET/PUT /api/company/clients/[id]/invoice-identity` (COMPANY_ADMIN uniquement) : identité de facturation d'un client de l'entreprise.

Écrans : Réglages › Facturation › onglet Factures, carte « Mentions légales et Factur-X » ; fiche client, carte « Identité de facturation » ; boutons « PDF » et « Factur-X » sur la carte du relevé de la commande et « Factur-X » à côté de « Télécharger le PDF » dans le portail.

Un refus renvoie `422` en texte brut : liste des données manquantes côté back-office, message générique côté client. Le PDF classique reste toujours disponible. L'export comptable CSV n'est pas modifié : il décrit les lignes, pas les documents, et une colonne supplémentaire changerait son format attendu.

## 3. Contrôles automatisés (hors ligne, `npm test`)

| Contrôle | Test |
|---|---|
| XML bien formé (prologue, balises, attributs, entités, caractères interdits) | `tests/facturx-xml.test.ts`, `tests/facturx-mapping.test.ts` (aide `tests/helpers/xml-wellformed.ts`) |
| Ordre des blocs imposé par le XSD CII (en-tête, parties, règlement, ventilation TVA) | `tests/facturx-xml.test.ts` |
| BR-02 à BR-11, BR-16, BR-21 à BR-27, BR-61, BR-CO-09/10/13/14/15/16/25/26, BR-S-02/05, BR-E-02/05/10, BR-AE-02/05/10 | `tests/facturx-xml.test.ts` |
| Arrondi HALF_UP au centime par taux, plusieurs taux, exonération, autoliquidation, avoir 381 | `tests/facturx-xml.test.ts` |
| Cohérence avec la facture stockée (TVA recalculée, total, lignes illisibles) | `tests/facturx-mapping.test.ts` |
| `factur-x.xml` embarqué, `/AF`, `/AFRelationship /Data`, `/EmbeddedFiles`, `text/xml`, `Params` | `tests/facturx-pdf.test.ts` |
| XMP : `pdfaid:part 3`, `conformance B`, `fx:DocumentType`, `fx:ConformanceLevel`, `fx:Version`, schéma d'extension, concordance avec Info | `tests/facturx-pdf.test.ts` |
| OutputIntent `GTS_PDFA1` + profil ICC sRGB chargé par LittleCMS (via sharp) | `tests/facturx-pdf.test.ts` |
| Incorporation sans retouche des pages (flux, MediaBox, polices) ; relevé classique identique (empreintes relevées avant la variante Factur-X) | `tests/facturx-pdf.test.ts` |
| Mentions légales visibles de la variante Factur-X alignées sur le XML | `tests/facturx-mapping.test.ts` |
| Écritures concurrentes de `settings` sans écrasement (réclamation `updatedAt`) | `tests/settings-claim.test.ts`, `tests/settings-claim-generalized.test.ts`, `npm run test:pg-settings` |
| Isolation entreprise/client et rôles (back-office, portail, réglages) | `tests/facturx-routes.test.ts`, `tests/facturx-mapping.test.ts` |

## 4. Limites — ce qui n'est PAS garanti

- **Validation officielle faite le 30 décembre 2026 (FACTELEC-1)** avec le validateur public de Super PDP (XSD Factur-X, Schematron EN 16931 et règles françaises BR-FR-Flux2) : cinq factures fictives produites par le générateur (deux taux, réglée en partie, réglée, franchise de TVA, client sans SIREN), aucun échec. Reste à refaire sur de vraies factures de recette. Les règles françaises ne sont appliquées par le validateur que si l'acheteur a un SIREN.
- **PDF/A-3b non strict.** Le relevé utilise les polices standard non embarquées de pdf-lib (Helvetica). PDF/A exige des polices embarquées : un validateur PDF/A (veraPDF) signalera cette non-conformité. Le XML, les métadonnées, l'OutputIntent et le fichier associé sont en place. Alternatives : (a) embarquer une police TTF libre via `@pdf-lib/fontkit` dans `invoice-pdf.ts` — modifie légèrement le rendu et ajoute une dépendance, à décider ; (b) conversion serveur PDF/A-3 (Ghostscript, Mustang) — hors périmètre Vercel actuel.
- **Profil ICC généré en code** (sRGB v2, primaires D50, courbe échantillonnée) : accepté par LittleCMS, non comparé au profil ICC officiel.
- **`AFRelationship /Data`** retenu ; les sources consultées divergent entre `Data` et `Alternative` pour la France : à confirmer avec la spécification FNFE en vigueur.
- **Mentions françaises PMD/PMT/AAB** en notes `IncludedNote` selon l'usage FNFE ; la règle exacte du profil français (CIUS) reste à confirmer.
- **Un seul taux de TVA par facture** côté Annona (le générateur en gère plusieurs). Une facture sans ligne de TVA est traitée comme exonérée et exige un motif ; si la TVA arrondie vaut 0 € pour un taux non nul, ce cas est mal classé (montant inférieur à 3 centimes).
- **Franchise en base (293 B) sans n° de TVA** : BR-E-02 est satisfaite par l'identifiant fiscal BT-32 (`SpecifiedTaxRegistration`, schéma `FC`), saisi dans les réglages ou, à défaut, repris du SIREN avec un avertissement. Ce traitement est une hypothèse à confirmer avec la FNFE et la plateforme agréée ; le représentant fiscal (BG-11) n'est pas géré. Une facture avec TVA exige toujours le n° de TVA.
- **Partie visible** : la variante Factur-X affiche les mentions portées par le XML (vendeur SIREN/SIRET/TVA ou BT-32, acheteur du XML, forme/capital/RCS, exonération, conditions, pénalités, indemnité de 40 €, escompte) et s'intitule « Facture ». Le relevé classique reste identique (empreintes de rendu vérifiées par `tests/facturx-pdf.test.ts`).
- **Facture payée** : `TotalPrepaidAmount` = TTC et `DuePayableAmount` = 0. Le modèle n'enregistre pas de paiement partiel ; le générateur le sait, aucun écran ne le produit.
- **Écritures concurrentes de `settings`** : toutes les écritures de `Company.settings` et `User.settings` (Factur-X, identité client, facturation, dispatch, localisation, tarifs, catégories, portail, tableaux de bord, préférences client, mini-admin, démo) passent par une réclamation sur `updatedAt` (`src/lib/database/claimed-settings-update.ts`, `src/lib/database/settings-claims.ts`) : aucune clé n'est perdue ; deux enregistrements simultanés du même réglage, ou cinq tentatives perdues, donnent un 409 « Rechargez puis réessayez ». Inventaire vérifié par `tests/settings-claim-generalized.test.ts`, exercé sur PostgreSQL réel par `npm run test:pg-settings` (RECETTE-2810, point 16). Seule exception volontaire : le (re)provisionnement d'une entreprise de démo remplace tout le JSON.
- **Réglages stockés invalides** : lus champ par champ ; un champ invalide est écarté, signalé dans l'écran et en avertissement Factur-X, les autres sont conservés. L'enregistrement est bloqué tant que les réglages n'ont pas été lus.
- **Ni avoir ni remise** dans le modèle Annona : le générateur sait produire un avoir 381, aucun écran n'en crée.
- **Acheteur** : sans identité de facturation, nom et adresse de livraison par défaut du client sont utilisés, pays supposé FR ; le SIREN client manquant n'est qu'un avertissement.
- **Date d'émission = `createdAt`** de la facture ; un Factur-X régénéré porte une date de production nouvelle mais le même XML.
- **Aucun clic navigateur** n'a été fait sur les nouveaux écrans ; spec Playwright `tests/e2e/facturx.spec.ts` écrite, non lancée.

## 5. Données à faire saisir par chaque entreprise

Réglages › Facturation › Factures › « Mentions légales et Factur-X » (administrateur) : raison sociale, SIREN, SIRET, adresse de facturation complète, pays, n° de TVA intracommunautaire, forme juridique, capital, RCS/RM, mention des pénalités de retard, conditions d'escompte ; facultatifs : IBAN/BIC, conditions de paiement, motif d'exonération (obligatoire si l'entreprise ne facture pas de TVA). Pour chaque client professionnel : fiche client › « Identité de facturation » (raison sociale, SIREN, TVA, adresse).

## 6. Envoi à la plateforme agréée (FACTELEC-1, en cours)

Plateforme choisie par Orso le 30 décembre 2026 : **Super PDP** (API `v1.beta`, [référence](https://api.superpdp.tech/openapi/superpdp.json), [guides](https://www.superpdp.tech/documentation)). L'option « Facture électronique transmise » reste « Bientôt disponible » : rien n'est encore branché dans l'application.

| Fichier | Rôle |
|---|---|
| `src/domains/invoice/facturx/approved-platform.ts` | contrat d'une plateforme agréée, indépendant de Super PDP |
| `src/domains/invoice/facturx/facturx-transmission.ts` | envoi d'une facture : SIREN du client, annuaire, contrôle officiel, dépôt |
| `src/domains/invoice/facturx/transmission-state.ts` | état affiché, déduit des événements de la plateforme |
| `src/lib/einvoicing/superpdp-client.ts` | client HTTP Super PDP |
| `scripts/einvoicing/sandbox-send.ts` | essai réel dans le bac à sable : `npm run superpdp:essai` |

Règles :

- **Adresse électronique (BT-34, BT-49)** : le SIREN dans l'annuaire de la réforme (schéma `0225`) ; l'e-mail (`EM`) seulement sans SIREN. À l'envoi, l'annuaire donne l'adresse : celle du SIREN, sinon la seule active ; plusieurs adresses sans défaut arrêtent l'envoi.
- **Cadre de facturation (BT-23)** : `B1` (vente de biens), `B2` quand la facture est entièrement réglée.
- **Jamais deux fois** : une réponse perdue pendant le dépôt donne « incertain ». La reprise cherche d'abord le dépôt par l'identifiant Annona (`external_id`) et n'envoie que s'il n'existe pas.
- **Compte du fournisseur** : chaque fournisseur autorise Annona sur son propre compte Super PDP (OAuth « authorization code »). D'après leur guide « Mandat de facturation », un logiciel de facturation n'a pas besoin de mandat signé. Le jeton de renouvellement change à chaque usage : il faudra l'enregistrer chiffré, avec une réclamation contre les usages simultanés.
- **Union européenne seulement** : Super PDP refuse un dépôt venant d'une adresse IP hors de l'Union européenne (constaté le 30 décembre 2026 depuis les États-Unis). Tout envoi part donc du serveur (`cdg1`, Paris) : ne pas changer la région dans `vercel.json`, et lancer `npm run superpdp:essai` depuis l'Union européenne.
- **Statuts** : lecture régulière de `invoice_events` à partir du dernier identifiant connu.

Reste à faire : voir FACTELEC-1 dans `TODO.md`.
