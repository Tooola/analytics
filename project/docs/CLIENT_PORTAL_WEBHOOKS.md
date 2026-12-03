# Webhooks du portail client

## URL à enregistrer auprès des fournisseurs

Les webhooks sont indépendants des JWT Client et Master. Ils vérifient les justificatifs du fournisseur avant toute modification d’un paiement.

| Fournisseur | Endpoint |
|---|---|
| PawaPay | `POST https://<API_HOST>/api/v1/payments/webhooks/pawapay` |
| PayPal | `POST https://<API_HOST>/api/v1/payments/webhooks/paypal` |

`API_HOST` est l’hôte public du backend FastAPI. En développement local, le fournisseur doit pouvoir joindre une URL HTTPS publique.

## Configuration Master Admin

Dans **Master Admin → Paramètres → Paiements** :

- **PawaPay Webhook Token / Public Key** : trois modes sont acceptés.
  - **Jeton Bearer partagé** (routeur/proxy) : envoyé dans `Authorization: Bearer <jeton>`.
  - **Clé publique PawaPay PEM** : les callbacks signés v2 utilisent RFC-9421 (`Signature`, `Signature-Input`, `Content-Digest`, `Signature-Date`) avec ECDSA P-256 / SHA-256. Laisser le champ vide pour que le backend récupère automatiquement les clés via `<PAWAPAY_API_URL>public-key/http`.
  - **Ancienne signature RSA** : `X-Signature`, `X-Kora-Signature` ou `X-PawaPay-Signature`, Base64, RSA-SHA256 sur le corps brut.
  - Si aucun secret n’est configuré, les callbacks non signés sont acceptés mais **ne peuvent jamais activer un forfait seuls** : le backend confirme toujours le dépôt auprès de l’API PawaPay avant toute transition.
- **PayPal Webhook ID** : identifiant du webhook créé dans le tableau de bord PayPal. Les identifiants API PayPal et le mode Sandbox/Live doivent également correspondre à l’environnement du webhook.

Les secrets sont stockés via `platform_settings` et chiffrés par `PlatformConfigService`. Configurer aussi `FRONTEND_URL` dans l’environnement backend : les liens d’invitation client sont générés à partir de cette URL.

## Traitement des événements

- **PawaPay** : une signature/autorisation valide ne suffit pas à activer le plan ; le backend confirme également le dépôt auprès de l’API PawaPay et vérifie montant/devise lorsque ces valeurs sont présentes. Les événements en attente sont acquittés sans transition. Les paiements déjà traités sont idempotents.
- **PayPal** : la signature est validée via `POST /v1/notifications/verify-webhook-signature`. `PAYMENT.CAPTURE.COMPLETED` peut finaliser un paiement associé à une commande locale. `CHECKOUT.ORDER.APPROVED` n’est pas considéré comme un paiement : il attend la capture. Les événements terminaux répétés ne réactivent pas ni ne prolongent l’abonnement.
- Seuls les paiements `pending` enregistrés localement et associés au fournisseur/référence reçus peuvent être finalisés.

Les tests automatisés couvrent les signatures PawaPay RFC-9421 (ECDSA P-256), l’ancienne signature RSA, le jeton Bearer, la vérification PayPal, le rejet d’une simple approbation PayPal et l’idempotence. Une vérification bout-en-bout avec les tableaux de bord Sandbox reste requise avant la mise en production.
