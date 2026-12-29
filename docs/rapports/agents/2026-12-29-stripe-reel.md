# STRIPE-1 — passage en réel, sans l'ouvrir (branche `orso/stripe-reel`)

Travail en cours. Critères :

- [ ] 1. Clé réelle acceptée seulement avec `VERCEL_ENV=production` ; mode connu partout
- [ ] 2. Interrupteur `STRIPE_CHECKOUT` (nouveaux abonnements seulement)
- [ ] 3. Test et réel jamais mélangés (identifiants, `livemode`)
- [ ] 4. SEPA : en cours, réussi, échoué, contesté ; double paiement refusé ; rejeu et désordre
- [ ] 5. `npm run stripe:sync -- --live`
- [ ] 6. Mode d'emploi dans `docs/OPERATIONS.md`, `.env.example`, commentaires
- [ ] 7. Tests
- [ ] Contre-vérification par un agent neuf
- [ ] `npm run check`, `npm run build`, `git diff --check`

Conception : à chaque événement, l'état est relu chez Stripe (abonnement, dernière facture, paiement), jamais déduit de l'ordre des événements.
