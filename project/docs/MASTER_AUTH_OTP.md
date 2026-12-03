# Connexion Master avec OTP

Le portail Master utilise un jeton séparé du portail Client (`oak_master_token`, claim JWT `type=dashboard`). La connexion se fait en deux étapes :

1. E-mail + mot de passe ; le backend envoie un code à 6 chiffres.
2. Saisie du code reçu ; le backend délivre le JWT Master.

## Compte Master initial

Dans `project/backend/.env`, renseigner les variables non versionnées :

```env
DASHBOARD_ADMIN_USERNAME=admin
DASHBOARD_ADMIN_PASSWORD=<mot-de-passe-fort>
DASHBOARD_ADMIN_EMAIL=<boite-mail-de-l-operateur>
```

Au démarrage, le backend associe l’adresse au compte superadmin existant uniquement si ce compte n’a pas encore d’adresse. Les comptes opérateurs créés ensuite doivent également avoir une adresse e-mail.

Les codes expirent après 10 minutes par défaut, avec un délai de renvoi et un maximum de tentatives configurables dans les paramètres OTP du Master Admin. En développement, le code est aussi visible dans le journal backend si le fallback console e-mail est actif.

Les sessions précédemment enregistrées sous `oak_token` sont migrées vers `oak_master_token` au prochain chargement pour éviter une déconnexion due à l’ancien stockage.
