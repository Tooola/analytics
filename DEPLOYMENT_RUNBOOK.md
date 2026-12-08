plutot regler la Section Account il faut qu'on regle le probleme, pourquoi ca fait page blanche si je viens sur la page : Dans la partie seeting du client
# Plan & Guide de Déploiement cPanel (`DEPLOYMENT_RUNBOOK.md`)

Ce document sert de référence unique pour l'équipe et pour l'assistant IA après **chaque modification** sur le projet **Open Analytics AI**.

---

## 1. Architecture de Production (cPanel)

| Composant | URL / Emplacement | Détails techniques |
|---|---|---|
| **Frontend (React / Vite)** | `https://j-ola-sun.com/` | Build statique depuis `project/frontend/dist` (`VITE_API_URL=https://api.ainalytics.j-ola-sun.com` via `project/frontend/.env.production`) |
| **Backend API (FastAPI)** | `https://api.ainalytics.j-ola-sun.com` | Déployé dans `/home/jolasun/api.ainalytics.j-ola-sun.com` |
| **Virtualenv Python** | `/home/jolasun/virtualenv/api.ainalytics.j-ola-sun.com/3.11` | Python 3.11 |
| **Processus API** | `127.0.0.1:8001` (`uvicorn app.main:app`) | Logs dans `/home/jolasun/api.ainalytics.j-ola-sun.com/logs/uvicorn.log` |
| **Branche Git** | `T-ola` (`Tooola/analytics.git`) | Déploiement backend piloté par `.cpanel.yml` |

### Ce que fait `.cpanel.yml` (et ce qu'il NE fait PAS)
Lors du clic sur **Deploy HEAD Commit** dans cPanel → *Git Version Control* :
- ✅ Copie `project/backend/app`, `project/backend/alembic`, `project/backend/alembic.ini`, `project/backend/passenger_wsgi.py`, `project/backend/requirements.txt` vers `/home/jolasun/api.ainalytics.j-ola-sun.com/`.
- ✅ Supprime les `__pycache__` et met à jour `tmp/restart.txt`.
- ❌ **Ne met pas à jour `.env`** (il reste propre au serveur, jamais versionné).
- ❌ **N'exécute pas `pip install -r requirements.txt`**.
- ❌ **N'exécute pas `alembic upgrade head`**.
- ❌ **Ne redémarre pas `uvicorn` sur le port `8001`**.
- ❌ **Ne build pas et ne déploie pas le frontend** (`project/frontend/dist`).

---

## 2. Étapes Locales (avant tout `git push`)

### A. Vérifier le code modifié
- **Si Backend modifié (`project/backend/`) :**
  ```powershell
  cd C:\Users\fayom\Downloads\analytics\project\backend
  .venv\Scripts\python -m pytest tests\test_security.py tests\test_validator.py -v
  ```
- **Si Frontend modifié (`project/frontend/`) :**
  1. Vérifier que `project/frontend/.env.production` contient bien :
     ```env
     VITE_API_URL=https://api.ainalytics.j-ola-sun.com
     ```
  2. Lancer le build de production :
     ```powershell
     cd C:\Users\fayom\Downloads\analytics\project\frontend
     npm run build
     ```
  *(Le dossier prêt à déployer est `project/frontend/dist/`.)*

### B. Commit & Push Git
> Ne jamais ajouter de fichier `.env` dans `git add`.

```powershell
cd C:\Users\fayom\Downloads\analytics
git status -s
git add <fichiers-modifies>
git commit -m "<type>(<scope>): <description claire>"
git push origin T-ola
```

---

## 3. Déploiement Backend sur cPanel (si `project/backend/` a changé)

### Étape 1 — Déployer les fichiers via cPanel Git
Dans cPanel → **Git™ Version Control** → **Manage** :
1. Cliquer sur **Update from Remote**.
2. Cliquer sur **Deploy HEAD Commit**.

### Étape 2 — Dépendances & Migrations (selon les fichiers touchés)
Ouvrir le **Terminal cPanel** :
```bash
source /home/jolasun/virtualenv/api.ainalytics.j-ola-sun.com/3.11/bin/activate
cd /home/jolasun/api.ainalytics.j-ola-sun.com
```

- **Uniquement si `requirements.txt` a changé :**
  ```bash
  pip install -r requirements.txt
  ```

- **Uniquement si `alembic/` ou un modèle SQLAlchemy (`app/models/`) a changé :**
  ```bash
  alembic upgrade head
  ```

- **Vérifier les permissions du `.env` (et la présence de `FRONTEND_URL=https://j-ola-sun.com`) :**
  ```bash
  grep -E '^(APP_ENV|FRONTEND_URL|SMTP_HOST|SMTP_FROM)=' .env
  chmod 600 .env
  ```

### Étape 3 — Redémarrer Uvicorn sur le port `8001`
```bash
pkill -f 'uvicorn app[.]main:app.*8001' || true
sleep 3
source /home/jolasun/virtualenv/api.ainalytics.j-ola-sun.com/3.11/bin/activate
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
mkdir -p logs
nohup uvicorn app.main:app --host 127.0.0.1 --port 8001 > logs/uvicorn.log 2>&1 &
sleep 10
tail -30 logs/uvicorn.log
```

### Étape 4 — Tests de santé après redémarrage
```bash
curl -s -w '\nHTTP %{http_code}\n' https://api.ainalytics.j-ola-sun.com/api/v1/health
curl -s -o /dev/null -w 'PUBLIC_PLANS HTTP %{http_code}\n' https://api.ainalytics.j-ola-sun.com/api/v1/public/plans
```
Les deux requêtes doivent retourner `HTTP 200`.

---

## 4. Déploiement Frontend sur cPanel (si `project/frontend/` a changé)

1. Construire le bundle localement en mode production (lit automatiquement `project/frontend/.env.production`) :
   ```powershell
   cd C:\Users\fayom\Downloads\analytics\project\frontend
   npm run build
   ```
2. Compresser uniquement le **contenu** de `project/frontend/dist/` (`index.html`, `assets/`, `favicon.svg`…).
3. Dans cPanel → **File Manager**, aller dans le dossier racine du site `https://j-ola-sun.com/` :
   - **Conserver** le fichier `.htaccess` de réécriture SPA (pour que `/app/*` et `/master/*` pointent sur `index.html`).
   - Remplacer `index.html` et le dossier `assets/`.
4. Tester dans le navigateur (navigation privée ou `Ctrl+Shift+R`) :
   - `https://j-ola-sun.com/` (Landing + tarifs dynamiques)
   - `https://j-ola-sun.com/app/login` (Portail Client)
   - `https://j-ola-sun.com/master/login` (Portail Master Admin)

---

## 5. Commandes de Maintenance Rapide (cPanel Terminal)

### Ajouter ou modifier une variable dans `.env` sans écraser les autres
```bash
cd /home/jolasun/api.ainalytics.j-ola-sun.com
source /home/jolasun/virtualenv/api.ainalytics.j-ola-sun.com/3.11/bin/activate
python - <<'EOF'
import pathlib

UPDATES = {
    "FRONTEND_URL": "https://j-ola-sun.com",
    # Ajouter d'autres clés ici au besoin sans les committer dans Git
}

p = pathlib.Path(".env")
lines = p.read_text().splitlines() if p.exists() else []
out, seen = [], set()
for line in lines:
    key = line.split("=", 1)[0].strip() if ("=" in line and not line.lstrip().startswith("#")) else None
    if key in UPDATES:
        out.append(f"{key}={UPDATES[key]}")
        seen.add(key)
    else:
        out.append(line)
for k, v in UPDATES.items():
    if k not in seen:
        out.append(f"{k}={v}")
p.write_text("\n".join(out) + "\n")
EOF
chmod 600 .env
```
*(Puis exécuter l'Étape 3 pour redémarrer Uvicorn.)*

### Aligner / réinitialiser le mot de passe d'un administrateur Master
```bash
source /home/jolasun/virtualenv/api.ainalytics.j-ola-sun.com/3.11/bin/activate
cd /home/jolasun/api.ainalytics.j-ola-sun.com
python - <<'EOF'
import getpass
from app.core.database import SessionLocal
from app.repositories.user_repo import UserRepository
from app.core.security import hash_password

admin_email = input("Email admin Master : ").strip()
new_password = getpass.getpass("Nouveau mot de passe : ")

with SessionLocal() as db:
    user = UserRepository(db).get_by_email(admin_email)
    if not user:
        raise SystemExit(f"Utilisateur introuvable : {admin_email}")
    user.password_hash = hash_password(new_password)
    db.commit()
    print("Mot de passe mis à jour pour :", user.username)
EOF
```

### Consulter les logs et vérifier le processus en cours
```bash
cd /home/jolasun/api.ainalytics.j-ola-sun.com
pgrep -af 'uvicorn app[.]main:app'
tail -50 logs/uvicorn.log
```

---

## 6. Règles pour Guider l'Assistant IA Après Chaque Modification

Après toute intervention sur le code, l'assistant IA doit systématiquement :
1. **Lister l'impact exact** :
   - `[ ]` Backend modifié (`project/backend/app/...`) → Déployer via cPanel Git + redémarrer Uvicorn (Section 3).
   - `[ ]` Dépendances modifiées (`project/backend/requirements.txt`) → Exécuter `pip install -r requirements.txt` (Section 3.2).
   - `[ ]` Schéma BDD modifié (`alembic/` / `app/models/`) → Exécuter `alembic upgrade head` (Section 3.2).
   - `[ ]` Nouvelle variable d'environnement requise → Fournir la commande `.env` (Section 5) **sans jamais exposer de secret dans Git**.
   - `[ ]` Frontend modifié (`project/frontend/src/...`) → Exécuter `npm run build` et uploader `project/frontend/dist/` (Section 4).
2. **Donner uniquement les commandes cPanel pertinentes** à copier-coller selon les cases cochées ci-dessus.
3. **Inclure la commande de vérification (`curl` / log check)** pour confirmer que le déploiement est sain.
