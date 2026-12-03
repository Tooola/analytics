# Plan de migration PostgreSQL et de préparation à la production

**Statut :** plan approuvé pour démarrer la préparation  
**Priorité :** PostgreSQL neuf, seed de production, déploiement cPanel  
**Données existantes :** ne pas supprimer avant sauvegarde et validation de la nouvelle instance  
**Démo publique :** supprimée du périmètre; aucun jeu de données ni aucune clé API de démonstration ne doit être publié sur la landing ou dans les assets statiques.

## 1. Audit de l’existant

- L’application utilise SQLAlchemy synchrone et accepte SQLite comme PostgreSQL via `DATABASE_URL`.
- PostgreSQL est configuré dans Docker Compose et Render; le développement local utilise SQLite. La documentation cPanel traite PostgreSQL comme optionnel et recommande encore SQLite pour certains déploiements.
- Le démarrage appelle `ensure_saas_schema()` et `Base.metadata.create_all()`. Alembic n’est donc pas encore l’unique source de vérité du schéma.
- L’unique migration Alembic versionnée ne décrit que le schéma historique principal; le modèle courant comprend aussi le SaaS, les comptes, les organisations, les abonnements, les paiements, les invitations et les notifications.
- `migrate_db.py` est un script SQLite spécifique et ne doit pas servir à la migration vers PostgreSQL.
- Les tests créent actuellement leurs bases en SQLite; aucune validation PostgreSQL complète n’est établie.
- Les seeds de démarrage couvrent le catalogue (devises, plans, add-ons et CMS) et le compte Master fourni par variables d’environnement. Le seed de démo est séparé.
- Les lignes d’analyse sont envoyées dans la requête; le pipeline enregistre les résultats et insights, pas le jeu de données brut complet. Une requête d’analyse est synchrone et limitée à 10 000 lignes, sans limite applicative explicite de taille en octets identifiée.
- Les résultats JSON sont stockés en colonnes texte. Les montants financiers sont stockés en `Float`.
- Les clés API sont hashées et montrées une fois, mais `Application.api_key_hash` n’a pas d’index identifié. Le rate limiting SlowAPI n’a pas de backend Redis configuré et reste local au processus.
- `Application.name` et `Application.slug` sont globalement uniques; `organization_id` sur les applications et runs est nullable et sans clé étrangère.

## 2. Sécurité — actions préalables

1. **Identifiants Master :** un fichier suivi par Git contient une valeur qui ressemble à un mot de passe administrateur. Ne pas la réutiliser; la changer et considérer l’ancienne comme compromise. La suppression d’un secret du fichier courant ne l’efface pas de l’historique Git.
2. **Assets de démo :** `seed_demo.py` écrit des clés API dans `frontend/public/demo-samples.json`, que le frontend peut servir directement. Le fichier est présent localement même s’il est ignoré par Git. Révoquer toute clé qu’il contient avant de publier, supprimer ce mécanisme public et ne jamais inclure de secret dans un bundle React.
3. Le générateur `generate_demo_data.py` affiche aussi une clé dans sa sortie console. Corriger ce comportement avant de l’utiliser en environnement partagé.
4. Le endpoint public `POST /applications` permet de créer des applications et clés sans authentification. Décider si cette auto-inscription reste nécessaire; sinon la réserver au parcours authentifié. Si elle reste, ajouter protection anti-abus, quotas et surveillance.
5. Utiliser des secrets distincts et obligatoires en production pour les clés API, JWT Master, JWT client et chiffrement des paramètres. Prévoir une rotation coordonnée des clés et sessions.
6. Restreindre CORS aux origines de production; contrôler les en-têtes proxy de rate limiting et les limites de corps des requêtes.

## 3. Plan d’exécution

### Phase A — vérifier la cible cPanel et protéger le retour arrière

- Confirmer que l’offre cPanel permet de créer une base PostgreSQL, un utilisateur avec les droits nécessaires et une connexion depuis l’application Python.
- Si PostgreSQL n’est pas disponible sur cPanel, choisir une base PostgreSQL gérée et accessible depuis cPanel; ne pas basculer en production vers SQLite pour tenir la date.
- Identifier les chemins SQLite réellement utilisés et la base actuellement en production. Sauvegarder les fichiers SQLite et exporter les schémas/données utiles.
- La demande est de repartir à zéro : préparer une **nouvelle base PostgreSQL vide**, sans importer les anciens clients. Garder l’ancienne base comme sauvegarde de retour arrière jusqu’à validation.
- Changer les secrets exposés et préparer les nouvelles clés API. Les clés API existantes ne sont pas récupérables en clair et seront invalidées par un reset; les intégrations devront recevoir leurs nouvelles clés.

**Gate :** ne pas exécuter de `DROP`, supprimer de fichier DB ou écraser une base distante tant que l’URL cible, la sauvegarde et les identifiants PostgreSQL ne sont pas vérifiés.

### Phase B — schéma PostgreSQL reproductible

- Établir une migration Alembic complète à partir des modèles réellement utilisés, y compris les tables SaaS et les colonnes absentes de la migration historique (`organization_id`, identité opérateur, preuves d’insight, etc.).
- Tester cette migration sur une base PostgreSQL jetable et vide avant cPanel.
- Faire d’Alembic le mécanisme de migration exécuté explicitement avant le redémarrage cPanel. Retirer progressivement les mutations de schéma au démarrage (`create_all` et DDL ad hoc) une fois la migration complète.
- Pour limiter les régressions, conserver initialement les identifiants `String(36)` compatibles UUID; ne pas changer les URLs ou contrats JSON existants.
- Ajouter des clés étrangères et contraintes tenant après inspection des données de référence. En particulier, définir les règles de propriété entre organisation, application, dataset et run.
- Ajouter les index correspondant aux requêtes réelles : hash de clé API, applications par organisation, runs par organisation/application et date, insights par run/date, ainsi que les index des tables de quotas et abonnements.
- Migrer les résultats JSON et preuves d’insights vers `JSONB` si les requêtes PostgreSQL et les usages le justifient. Utiliser `NUMERIC` pour montants et taux financiers.
- Réduire les contraintes globales d’application (nom/slug) vers une portée tenant lorsque les routes et repositories seront prêts à résoudre les ressources sans ambiguïté.

### Phase C — seed propre, sans démo publique

Créer un seed versionné, idempotent et transactionnel :

1. catalogue de devises, plans, add-ons et contenu CMS;
2. compte Master initial provisionné depuis des secrets, avec changement de mot de passe obligatoire;
3. application et dataset internes nécessaires au Quick Test, sans clé API réutilisable publiée;
4. **aucun faux compte client, aucune clé API de démo et aucun jeu de données exposé par la landing en production**.

Les données de démonstration, si elles restent utiles aux tests internes, doivent être dans un seed séparé, activable uniquement en développement/test et avec des clés non sensibles. Retirer la récupération de `demo-samples.json` du frontend public et empêcher sa copie dans les artefacts de déploiement.

### Phase D — sécurité et capacité

- Indexer les identifiants de clés API et prévoir une table de credentials versionnée (identifiant public court, hash/HMAC, dates, scopes, révocation, dernière utilisation) pour permettre une rotation avec courte période de chevauchement.
- Conserver les clés brutes uniquement à la création; ne pas les logger, ne pas les placer dans les exemples ou assets, et auditer les endpoints qui les renvoient.
- Ajouter une limite de taille en octets aux requêtes d’analyse, en complément de la limite de lignes.
- Configurer les pools SQLAlchemy selon le nombre de workers et la limite de connexions PostgreSQL; envisager PgBouncer si plusieurs instances sont utilisées.
- **Redis :** pertinent immédiatement pour partager le rate limiting entre processus/instances. Pour les analyses coûteuses, Redis peut servir de broker de tâches avec une table de jobs PostgreSQL pour suivi et reprise. Ne pas ajouter de cache d’insights avant d’avoir des mesures; si ajouté, inclure tenant, application, payload canonique, schéma, options, langue et version du moteur dans la clé.
- Éviter les `commit()` successifs du repository pour un même run; définir une transaction claire et un comportement de reprise/idempotence.
- Garder les endpoints et formes de réponses v1 actuels. Ajouter les jobs asynchrones sans casser les clients qui attendent `/analyze` synchrone.

### Phase E — tests, bascule et retour arrière

- Ajouter une suite d’intégration exécutée contre PostgreSQL, en plus des tests SQLite existants.
- Valider migrations depuis une base vide, seed répété, création Master/client, création d’application/dataset, génération de clé, rotation/révocation, quotas, ingestion, insights JSON, paiements et historique.
- Exécuter un test de charge réaliste; définir les limites de payload, concurrence, temps de réponse et connexions DB avant d’annoncer une capacité « millions d’utilisateurs ».
- Déployer d’abord sur la nouvelle base, vérifier l’API et le dashboard, puis basculer cPanel. Garder la base précédente en lecture seule jusqu’au feu vert; supprimer l’ancienne uniquement après confirmation séparée.

## 4. Travaux produit à planifier après la bascule

- **Landing :** conserver l’identité et la proposition de valeur, reformuler pour les décideurs non techniques; retirer les démos publiques et les assets de données.
- **Guide d’intégration par application :** générer un document à partir de l’application, de ses datasets/champs et du forfait. Permettre un niveau débutant/intermédiaire/avancé et le choix des sections. Le backend doit filtrer ce que le forfait autorise. Le document utilise un placeholder de clé et ne contient jamais la clé réelle.
- **Accès par application :** nouvelle table de liaison membre/application, affectation dans l’invitation/gestion d’équipe et vérification serveur sur la liste des apps, l’historique et les endpoints associés. Définir une stratégie de transition pour les développeurs déjà invités.
- **Leads Master :** séparer la page Leads de Paiements sans supprimer les données ni les endpoints existants.
- **VIP :** compléter le modal d’organisation avec membres, historique, statut, cycle, devise et tous les overrides déjà acceptés par le backend; afficher clairement les valeurs héritées du plan.
- **Settings → Account :** reproduire le blanc dans un navigateur connecté et vérifier console/réseau avant de retenir un correctif. Le composant et le panneau existent dans le code; la cause n’est pas établie par inspection statique seule.

## 5. Fichiers probablement concernés

**PostgreSQL et migrations**
- `project/backend/app/core/database.py`
- `project/backend/app/core/migrations.py`, `project/backend/app/main.py`
- `project/backend/alembic/env.py`, `project/backend/alembic/versions/*`
- `project/backend/app/models/__init__.py`, `saas_master.py`, `saas_tenant.py`
- `project/backend/app/repositories/*`

**Déploiement et rate limiting**
- `project/docker-compose.yml`, `project/render.yaml`
- `project/backend/Dockerfile`, `requirements.txt`
- `project/backend/app/core/config.py`, `core/ratelimit.py`
- `project/COMMANDES.md`, README et guides cPanel/Render

**API keys, ingestion et résultats**
- `project/backend/app/core/security.py`
- `project/backend/app/api/dependencies.py`
- `project/backend/app/api/routes/applications.py`, `datasets.py`, `analytics.py`, `insights.py`
- `project/backend/app/schemas/application.py`, `dataset.py`, `analytics.py`
- `project/backend/app/repositories/application_repo.py`, `analysis_repo.py`
- services `analytics/`, `insights/`, `ai/`

**Seeds et démonstration**
- `project/backend/app/services/seed_service.py`, `dashboard_auth.py`
- `project/backend/scripts/seed_demo.py`, `generate_demo_data.py`, `migrate_db.py`
- `project/frontend/src/pages/Analytics.jsx`, `QuickTest.jsx`, `LandingPage.jsx`
- `project/frontend/public/demo-samples.json` et configuration de déploiement frontend

**Évolutions métier**
- applications/invitations : modèles tenant, `client_auth.py`, `client_portal.py`, `ClientWorkspacePages.jsx`
- guide généré : nouveaux services/routes et interface client; guides existants dans `project/docs/`
- Leads : `master_admin.py`, `MasterPortalShell.jsx`, pages Master
- VIP : `master_admin.py`, `MasterOrganizations.jsx`
- tests : suites backend, tests PostgreSQL et tests d’intégration frontend.

## Prochaine étape

Le plan est enregistré à la racine dans **`PLAN_MIGRATION_POSTGRES_REDIS_PRODUCTION.md`**. J’ai confirmé que Docker n’est pas installé ici; je ne peux donc pas créer une PostgreSQL locale via Compose. Le premier contrôle opérationnel est la disponibilité réelle de PostgreSQL sur ton cPanel ou d’une base gérée externe. La migration distante et toute suppression restent conditionnées à une sauvegarde et à la vérification de la cible. Aucun code applicatif n’a encore été modifié dans ce tour.

## 6. Statut d’exécution (2026-12-03)

- ✅ **Migration Alembic complète** : révision `e9c30f13c57b` (après `b3aabaadbb1e`) créée par autogenerate, couvrant tout le schéma SaaS courant. Validée sur SQLite (équivalence stricte avec `Base.metadata.create_all`) et sur PostgreSQL 18 (instance de test isolée, port local 5433).
- ✅ **Bootstrap au démarrage** : `app/core/schema_bootstrap.py` appelé dans `main.py` avant `ensure_saas_schema`. Base vide → `alembic upgrade head` ; base legacy sans `alembic_version` → `stamp head` ; version obsolète avec objets déjà créés → `stamp head` de repli. Verrou advisory PostgreSQL pour les workers concurrents. Échec = log, jamais de blocage du démarrage.
- ✅ **Seed de production validé sur PostgreSQL vierge** : à la première connexion, migrations + graines automatiques (4 plans, 11 devises, 4 add-ons, 8 contenus CMS, compte Master), `GET /api/v1/public/plans` → 200, `alembic_version` = head. Aucune donnée de démonstration créée.
- ✅ **Démo publique supprimée** : boîte simulée de la landing (faux JSON + faux insights), route `/demo`, composant `DemoSandbox`, fichier `frontend/public/demo-samples.json`, récupération côté `Analytics.jsx` ; CTA de la landing redirigés vers l’inscription ; `seed_demo.py` écrit hors du dossier public (`backend/.demo-samples.json`, ignoré par Git) ; clés masquées dans `generate_demo_data.py` ; textes CTA mis à jour (FR/EN + seed CMS).
- ✅ **Bundle cPanel resynchronisé** : `backend_cpanel/` reçoit `app/` complet, `alembic/`, `alembic.ini`, `requirements.txt` à jour (le bundle était très en retard : routes SaaS, modèles et services manquaient). `README_CPANEL.txt` réécrit (étapes PostgreSQL, Alembic au démarrage, interdiction de `migrate_db.py`, règles de sécurité) et template `DATABASE_URL` PostgreSQL ajouté en commentaire dans `.env`.
- ✅ **Validation** : 238 tests backend OK (dont 3 tests dédiés du bootstrap), lint frontend OK, build frontend OK.
- ⏳ **En attente** : vérification de la disponibilité de PostgreSQL sur ton cPanel (base + utilisateur à créer, puis renseigner `DATABASE_URL` dans `backend_cpanel/.env`).
- ⏳ **Sécurité à traiter** : faire tourner les secrets exposés (valeur type mot de passe dans `REPRISE_BACKEND.md`, anciennes clés de démonstration, jeton PawaPay de test). 
