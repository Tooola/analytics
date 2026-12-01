# Open Analytics AI — Plan d’Architecture & d’Implémentation SaaS Multi-Tenant (v4)

> **Statut** : Plan consolidé prêt pour exécution (Lot 1 → Lot 3 → Lot 2 → Lot 4)  
> **Date** : 1er décembre 2026  
> **Auteur** : ITTIQ  
> **Règle d’or** : Architecture modulaire et étanche — chaque espace (Public / Master Admin / Client) évolue indépendamment sans casser l’existant ni les autres portails.

---

## 1. Principes d’Architecture & Scalabilité

La plateforme repose sur **un seul backend FastAPI modulaire** et **un seul frontend React/Vite découpé en 3 portails hermétiques + 1 démo publique isolée** via `react-router-dom`.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  PORTAIL 1 — PUBLIC                                                          │
│   /                  → Landing Page marketing (CMS & Plans/Devises BDD)     │
│   /demo              → Test Rapide autonome (ZÉRO Sidebar, ZÉRO autre menu)  │
├──────────────────────────────────────────────────────────────────────────────┤
│  PORTAIL 2 — CLIENT / ORGANISATIONS                                          │
│   /app/login         → Connexion membre d'organisation (JWT client)         │
│   /app/register      → Onboarding Étapes 1 à 3 (Org+Pays -> Owner -> OTP)   │
│   /app/onboarding    → Onboarding Étapes 4 à 5 (Plan pré-sélectionné -> Pay) │
│   /app/*             → Dashboard Organisation isolé par org_id & RBAC       │
├──────────────────────────────────────────────────────────────────────────────┤
│  PORTAIL 3 — MASTER ADMIN (ITTIQ Interne — Priorité Configuration)           │
│   /master/login      → Connexion opérateur ITTIQ (JWT master)               │
│   /master/*          → Pilotage global, outils existants & toute config     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Garanties anti-régression & évolutivité
1. **Deux JWT strictement non-interchangeables** :
   - `oak_master_token` (`type: "master"`) pour `/api/v1/master/*`.
   - `oak_client_token` (`type: "client"`, contenant `org_id`, `member_role`, `email_verified`, `onboarding_completed`) pour `/api/v1/client/*`.
   - Les dépendances FastAPI vérifient explicitement le claim `type` : un token client est refusé sur `/master/*`, un token master n’accède pas à `/client/*` (sauf jeton temporaire d’impersonation 1h tracé).
2. **Isolation Frontend (`shared/` vs `portals/`)** :
   - Deux clients HTTP distincts générés par `httpClient.js` (`masterApi` et `clientApi`), chacun avec sa clé `localStorage` et son événement de session expirée.
   - Modifier une vue du Master Admin ne touche ni ne déconnecte jamais l’espace Client, et inversement.
3. **Configuration 100% pilotée depuis le Master Admin (`PlatformConfigService`)** :
   - Lecture prioritaire depuis `platform_settings` en BDD (secrets chiffrés via `SETTINGS_ENCRYPTION_KEY`) avec fallback automatique sur `.env`.
   - Permet de modifier à chaud sans redéploiement : **SMTP Brevo**, **PayPal**, **PawaPay**, **Groq / Modèle IA**, **Plans & Quotas**, **Pays & Taux de change**, **Catalogue Add-ons**, **Textes CMS de la Landing**, **Durées Trial & OTP**.
4. **API SDK & Apps existantes préservées** :
   - Les routes `/api/v1/analyze*`, `/api/v1/applications*`, `/api/v1/datasets*`, `/api/v1/insights*` restent intactes pour les SDKs Python/TypeScript et les 19 applications déjà enregistrées.

---

## 2. Quotas, Devises Dynamiques & Pays

### 2.1 Plans de référence (Seed dynamique — modifiables depuis Master Admin)
Règle retenue : **50 requêtes/mois pour le Gratuit**, puis **progression par bond de ×2** sur les offres payantes. **1 analyse lancée = 1 requête décomptée** (avec ou sans IA).

| Plan (slug) | Nom FR / EN | Prix base (USD) | Quotas requêtes / mois | Apps max | Membres max | Historique | Public / Self-service |
|---|---|---:|---:|---:|---:|---:|---|
| `free` | Gratuit / Free | 0 $ | **50** | 1 | 1 | 7 jours | ✅ Oui (Trial / Découverte) |
| `starter` | Starter PME / Starter | 29 $/mois (24 $/mois annuel) | **500** *(ou 1 000 — réglable Master)* | 3 | 5 | 90 jours | ✅ Oui |
| `enterprise` | Entreprise / Enterprise | 99 $/mois (82 $/mois annuel) | **1 000** *(×2 de Starter — réglable Master)* | 10 | 20 | 365 jours | ✅ Oui |
| `custom` | Sur-Mesure / VIP | Devis | Illimité / Sur-mesure | Illimité | Illimité | Illimité | ❌ Non (Contact ITTIQ / Master Admin uniquement) |

> **Source unique de vérité** : La Landing Page (`#pricing`) et l’Onboarding Client lisent **tous les deux** `GET /api/v1/public/plans?country=XX&cycle=monthly|yearly`. Plus aucun quota ou prix n’est codé en dur dans React.

### 2.2 Pays & Conversion Dynamique des Devises (`currency_country.py`)
Inspiré de `project/payments/payment.controller.ts` (`resolvePawaPayConfig` + `currencyService`) :
- À partir du pays sélectionné (ex. sur la Landing ou à l’Étape 1 de l’inscription), le backend :
  1. Associe automatiquement l’**indicatif téléphonique** (ex. `BJ → +229`, `CI → +225`, `SN → +221`, `FR → +33`, `US → +1`, `CM → +237`, `NG → +234`, `GH → +233`, `KE → +254`, etc.).
  2. Détermine la **devise locale** (`XOF`, `XAF`, `EUR`, `USD`, `NGN`, `GHS`, `KES`, `GBP`, `CAD`, `MAD`...) et la règle d’arrondi (`0` décimale pour `XOF/XAF/NGN`, `2` décimales pour `USD/EUR/GBP`).
  3. Convertit les prix base USD des plans et add-ons via la table `currency_rates` (taux de change initialisés au seed et modifiables depuis le Master Admin).
  4. **Méthodes de paiement** : aucune restriction ou filtrage par pays — toutes les méthodes activées sur la plateforme (PayPal / Carte, Mobile Money PawaPay, etc.) sont affichées afin de laisser libre choix au client.

---

## 3. Service Email (Brevo SMTP + Fallback Console)

- **Configuration par défaut (`.env`, non versionnée)** :
  - `SMTP_HOST=smtp-relay.brevo.com`
  - `SMTP_PORT=587` (STARTTLS)
  - `SMTP_USER=...`
  - `SMTP_PASSWORD=...`
  - `SMTP_FROM=support@civictinz.com`
  - `SMTP_CONSOLE_FALLBACK=true` *(en dev)*
- **Surcharge Master Admin** : Tous ces champs sont éditables depuis Master Admin → Paramètres → Email.
- **Comportement d’envoi OTP** :
  1. Envoi via Brevo SMTP (email HTML bilingue FR/EN contenant le code 6 chiffres et la durée de validité de 10 minutes).
  2. En parallèle lorsque `SMTP_CONSOLE_FALLBACK=true` (ou en mode `development`), affichage immédiat du code dans la console backend (`[DEV OTP] email -> code: XXXXXX`) pour permettre des tests instantanés même sans attendre l’email ou sans réseau.

---

## 4. Parcours Client Complet (5 Étapes Standard Pro)

Inspiré directement des écrans fournis (avec retrait de *Business Verification* et remplacement par **Plan** + **Paiement**) :

### Phase A — Création du Compte & Vérification (Stepper 1 · 2 · 3)

| Étape | Écran | Champs & Règles | Endpoints Backend |
|---|---|---|---|
| **1. Organization Information** | `StepOrganization.jsx` | • Switch langue `FR / EN` en haut à droite<br>• **Organization Name** *<br>• **Contact Email** * (vérification disponibilité en temps réel via debounce)<br>• **Organization Type** * (Startup, PME, Entreprise, Coopérative, ONG, Agence, E-commerce, Finance, Autre)<br>• **Country** * → **State / Region** → **City**<br>• **Contact Phone** * (indicatif auto selon pays + validation format)<br>• **Currency** * (calculée automatiquement et verrouillée selon le pays, ex. `XOF (CFA)`)<br>• Mémorisation transparente de `intended_plan` + `intended_cycle` si le visiteur vient d’une carte de la Landing Page | `GET /api/v1/public/countries`<br>`GET /api/v1/public/check-email?email=...` |
| **2. Owner Information** | `StepOwner.jsx` | • **First Name** *, **Last Name** *<br>• **Contact Email** * (pré-rempli et verrouillé depuis l’étape 1)<br>• **Password** * avec barre de force en temps réel + 5 critères (`8+ chars`, `a-z`, `A-Z`, `0-9`, `!@#$%^&*`)<br>• **Confirm Password** *<br>• Checkbox `Terms of Service & Privacy Policy` *<br>• Boutons `Back` et `Send code →` | `POST /api/v1/client/auth/register` *(crée le membre `email_verified=false` + l’org brouillon `onboarding_step=3` + envoie l’OTP 6 chiffres via Brevo + log console)* |
| **3. Verify Your Email** | `StepVerifyOtp.jsx` | • Rappel de l’email destinataire<br>• **6 cases individuelles OTP** (auto-focus case suivante, support copier-coller complet)<br>• **Timer d’expiration** (`10:00`) + **timer de renvoi** (`60s` puis bouton `Resend code`)<br>• Max 5 tentatives par code<br>• Boutons `Back` et `Verify` | `POST /api/v1/client/auth/verify-otp` *(passe `email_verified=true` et délivre le `oak_client_token` avec `onboarding_completed=false`)*<br>`POST /api/v1/client/auth/resend-otp` |

### Phase B — Finalisation Onboarding (Stepper 4 · 5 — sans Business Verification)

| Étape | Écran | Comportement | Endpoints Backend |
|---|---|---|---|
| **4. Choose Your Plan** | `StepPlanSelection.jsx` | • Affiche les plans dynamiques depuis `GET /api/v1/public/plans?country={org.country}` dans la **devise de l’organisation** (`XOF`, `EUR`, `USD`...)<br>• Toggle `Mensuel / Annuel (-17%)`<br>• **Si l’utilisateur avait cliqué un plan depuis la Landing**, celui-ci (et son cycle) est **pré-sélectionné par défaut**<br>• Si **Gratuit (50 req/mois)** : bouton « Activer l’essai / démarrer » → `onboarding_completed=true` → redirection directe `/app/home`<br>• Si **Payant (Starter / Entreprise)** : enregistre le choix et passe à l’Étape 5<br>• Si **Sur-Mesure** : lien vers contact ITTIQ | `GET /api/v1/public/plans`<br>`POST /api/v1/client/onboarding/select-plan` |
| **5. Payment Method** | `StepPaymentMethod.jsx` | • Récapitulatif transparent (Organisation, Pays, Plan, Cycle, Montant en devise locale + équivalent USD si PayPal)<br>• **Affichage de toutes les méthodes de paiement actives** (PayPal, Mobile Money PawaPay, etc.) sans filtrage par pays — libre choix au client<br>• Option `Mode test / Sandbox` (activable depuis Master Admin) ou redirection checkout réelle<br>• Confirmation / capture / webhook → active l’abonnement + `onboarding_completed=true` → redirection `/app/home` | `POST /api/v1/client/payments/paypal/create-order`<br>`GET /api/v1/client/payments/paypal/capture`<br>`POST /api/v1/client/payments/pawapay/initiate`<br>`GET /api/v1/payments/status/{ref}` |

> **Reprise de session intelligente (`ClientLogin.jsx`)** : si un utilisateur se reconnecte alors que `email_verified=false` → redirection Étape 3 (`/app/verify-otp`). Si `email_verified=true` et `onboarding_completed=false` → redirection Étape 4 (`/app/onboarding`). Sinon → `/app/home`.

---

## 5. Architecture Frontend & Backend Détail des Portails

### 5.1 Démo Publique Isolée (`/demo`)
- Accessible depuis les boutons « Tester Gratuitement » / « Tester le Moteur en Direct » de la Landing.
- Rends uniquement un mini-bandeau public (`← Retour au site`, switcher `FR/EN`, `☀/🌙`) + `<QuickTest />` (onglets `Test Rapide` & `Comparaison`).
- **Aucune `<Sidebar />`**, aucun accès aux onglets `Analytics`, `History`, `AppsManager`, `UsersManager` ni au dashboard.

### 5.2 Portail Master Admin (`/master/*` — ITTIQ Interne)
- **Layout** : `MasterLayout.jsx` avec Sidebar verticale groupée (protégée par `oak_master_token`).
- **Outils existants conservés & réintégrés sans régression** :
  - `Overview.jsx` (restauré avec KPIs SaaS en plus des KPIs moteur)
  - `QuickTest.jsx`, `Analytics.jsx`, `History.jsx` (+ filtre par organisation)
  - `AppsManager.jsx` (+ colonne/filtre organisation), `UsersManager.jsx` (admins ITTIQ)
- **Nouveaux modules de pilotage total (sans toucher au code)** :
  - `MasterOrganizations.jsx` : liste, recherche, création manuelle (dont VIP / `created_via_admin`), changement de plan forcé, suspension/réactivation, impersonation client (1h), reset quota.
  - `MasterPlans.jsx` : création/édition/désactivation des plans (prix USD, quotas, trial, public/VIP, features, prix add-ons).
  - `MasterCurrencies.jsx` : gestion des pays actifs, devises et taux de conversion.
  - `MasterAddons.jsx` : catalogue d’add-ons et règles par plan.
  - `MasterPayments.jsx` : abonnements, transactions PayPal/PawaPay, enregistrement de paiement manuel (virement/espèce → active le plan), leads du formulaire Contact.
  - `MasterCMS.jsx` : édition FR/EN des textes de la Landing Page.
  - `MasterSettings.jsx` : configuration centralisée **SMTP (Brevo/Custom) + bouton test email**, **PayPal**, **PawaPay**, **Groq/AI**, **OTP (TTL/longueur/fallback console)**, **Trial**, **Identité**.

### 5.3 Portail Client / Organisation (`/app/*`)
- **Layout** : `ClientLayout.jsx` avec Sidebar client isolée (jauge quota `X / max_requests`, badge plan, menus filtrés selon les permissions RBAC).
- **Pages** :
  - `OrgHome.jsx` : consommation mensuelle, applications, membres, statut abonnement, alertes quota.
  - `OrgQuickTest.jsx` : test rapide au sein de l’org (chaque exécution décompte `1 requête`).
  - `OrgApps.jsx` : gestion des apps & clés API isolées par `org_id` + snippets SDK.
  - `OrgHistory.jsx` : historique des analyses de l’organisation uniquement.
  - `OrgTeam.jsx` : liste des membres, rôles (`owner`, `admin`, `developer`, `viewer`), invitations par email.
  - `OrgRoles.jsx` *(Owner uniquement)* : matrice de permissions configurable par rôle (`org_role_permissions`).
  - `OrgSubscription.jsx`, `OrgAddons.jsx`, `OrgBilling.jsx`, `OrgSettings.jsx`.

---

## 6. Schéma Base de Données Consolidé

- **Tables existantes inchangées + liens additifs** :
  - `applications` (+ `organization_id` nullable pour compatibilité avec les 19 apps existantes), `datasets`, `dataset_fields`, `analysis_runs` (+ `organization_id` nullable), `insights`, `users` (Master admins ITTIQ).
- **Tables SaaS / Master** :
  - `plans`, `currency_rates`, `addon_catalog`, `cms_content`, `platform_settings`, `contact_leads`.
- **Tables Multi-Tenant / Client** :
  - `organizations` (`name`, `slug`, `org_type`, `country`, `state_region`, `city`, `phone`, `currency`, `plan_id`, `billing_cycle`, `intended_plan_slug`, `intended_cycle`, `status`, `trial_ends_at`, `onboarding_completed`, `onboarding_step`, `requests_this_month`, `billing_month`, `created_via_admin`, `is_suspended`)
  - `org_members` (`org_id`, `first_name`, `last_name`, `full_name`, `email`, `password_hash`, `role`, `email_verified`, `email_verified_at`, `is_active`, `last_login_at`)
  - `email_otps` (`member_id`, `email`, `code_hash`, `expires_at`, `attempts`, `consumed_at`, `created_at`)
  - `org_role_permissions`, `org_invitations`, `org_addons`, `org_usage`, `payments`.

---

## 7. Ordre d’Exécution (Priorité Test Parcours Client avant Master)

Conformément à votre demande (**Lot 3 avant Lot 2 pour tester le parcours client au plus vite**) :

1. **Lot 1 — Socle Backend + Configuration + Démo Isolée (`/demo`)**
   - Mettre `project/backend/.env` à jour avec les clés SMTP Brevo (hors Git) et déclarer les champs SMTP + encryption dans `app/core/config.py`.
   - Créer les modèles DB complets (`saas_master.py`, `saas_tenant.py`), `PlatformConfigService`, `CurrencyCountryService`, `EmailService` (Brevo SMTP + fallback console), `QuotaService` (`1 analyse = 1 requête`), `seed_service` (Free=50, Starter=500, Enterprise=1000, Devises).
   - Exposer `/api/v1/public/*` (`plans?country=`, `countries`, `check-email`, `cms/landing`, `contact`) et `/api/v1/client/auth/*` + `/api/v1/client/onboarding/*`.
   - Installer `react-router-dom`, structurer `shared/` + `portals/`, créer `/demo` autonome **sans Sidebar**, redémarrer proprement le backend sur `:8000`.
   - *Tests* : endpoints publics, health, `/analyze/quick`, build Vite.

2. **Lot 3 — Landing Dynamique + Parcours Inscription / OTP / Onboarding 5 Étapes**
   - Connecter `LandingPage.jsx` aux API dynamiques (`/public/plans` avec sélecteur pays/devise + `/public/cms/landing` + `/public/contact`).
   - Implémenter les 5 écrans pro fidèles à vos maquettes :
     - Étape 1 : `Organization Information` (pays → région/ville + indicatif + devise auto + check email live)
     - Étape 2 : `Owner Information` (jauge mot de passe + CGU + envoi code)
     - Étape 3 : `Verify Your Email` (6 cases OTP + timer + renvoi)
     - Étape 4 : `Choose Your Plan` (plan mémorisé depuis Landing pré-sélectionné, devise locale, activation gratuite immédiate)
     - Étape 5 : `Payment Method` (PayPal / PawaPay Mobile Money + capture/confirmation + redirection vers `/app/home` squelette fonctionnel pour valider le bout-en-bout).
   - *Tests* : test complet d’inscription avec OTP réel Brevo + console, onboarding gratuit et onboarding payant sandbox.

3. **Lot 2 — Portail Master Admin (`/master/*`)**
   - `MasterLayout.jsx` + `MasterLogin.jsx` + réintégration intacte des 6 onglets existants (`Overview`, `QuickTest`, `Analytics`, `History`, `AppsManager`, `UsersManager`).
   - Toutes les vues de configuration dynamique : `MasterSettings` (SMTP + test envoi, PayPal, PawaPay, Groq, OTP, Trial), `MasterPlans`, `MasterCurrencies`, `MasterAddons`, `MasterOrganizations` (création manuelle, VIP, suspension, impersonation), `MasterCMS` & `MasterPayments`.
   - *Tests* : modification d’un prix/quota/devise/SMTP/CMS dans le Master Admin → vérification immédiate sur la Landing et l’Onboarding.

4. **Lot 4 — Portail Client Complet (`/app/*`), RBAC Owner, Quotas & Paiements Live**
   - Finalisation des pages client : `OrgHome`, `OrgQuickTest` (avec compteur quota), `OrgApps`, `OrgHistory`, `OrgTeam`, `OrgRoles` (matrice RBAC Owner), `OrgSubscription`, `OrgAddons`, `OrgBilling`, `OrgSettings`.
   - Finalisation PayPal + PawaPay (webhooks + facturation).
   - Tests de non-régression complets (API v1 existante, Master Admin, Parcours Client).
