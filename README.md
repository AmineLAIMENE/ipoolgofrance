# iPoolGo France

Site de vente des piscines gonflables rigides iPoolGo en France, édité par SAS Virage : https://ipoolgofrance.fr

Le site est statique (HTML, CSS, JavaScript, sans framework ni dépendance npm). Quatre Netlify Functions gèrent le paiement Stripe (Checkout), les e-mails Brevo et la page d'administration. Seul le dossier `public/` est mis en ligne.

## Mise en ligne sur Netlify

1. Dans Netlify, « Add new site » puis « Import an existing project », et choisissez ce dépôt. Aucune commande de build n'est nécessaire : `netlify.toml` règle tout.
2. Dans « Site configuration > Environment variables », créez les variables :

   | Variable | Contenu |
   |---|---|
   | `STRIPE_SECRET_KEY` | Clé restreinte Stripe `rk_...` (`rk_test_` pour essayer, `rk_live_` en production). Droits : Checkout Sessions et PaymentIntents en écriture, Charges en lecture |
   | `STRIPE_WEBHOOK_SECRET` | Secret de signature du webhook (`whsec_...`), si le webhook est créé |
   | `BREVO_API_KEY` | Clé API Brevo (e-mails transactionnels) |
   | `SELLER_EMAIL` | Facultatif : adresse qui reçoit l'alerte « [iPoolGoFrance.fr] Nouvelle commande payée » (par défaut `contact@gigifrance.fr`) |
   | `SENDER_EMAIL` | Facultatif : adresse d'expédition, validée dans Brevo (par défaut `noreply@ipoolgofrance.fr`) |
   | `ADMIN_USER`, `ADMIN_PASSWORD` | Compte de la page `/admin` |

3. Dans « Domain management », ajoutez `ipoolgofrance.fr` (domaine principal) et `ipoolgofrance.com`. Les redirections 301 vers `https://ipoolgofrance.fr` sont dans `netlify.toml`.
4. Facultatif : dans Stripe, « Développeurs > Webhooks », ajoutez l'adresse `https://ipoolgofrance.fr/.netlify/functions/webhook` avec les événements `checkout.session.completed` et `checkout.session.async_payment_succeeded`, puis copiez son secret dans `STRIPE_WEBHOOK_SECRET`. Sans webhook, les e-mails de commande partent quand le client revient sur `merci.html` (fonction `check-payment`) ; le webhook couvre en plus le client qui ferme la page de paiement sans revenir.
5. Relancez un déploiement après avoir créé les variables.

Les moyens de paiement proposés (carte, Apple Pay, Klarna...) se règlent dans le tableau de bord Stripe, pas dans le code. La clé publiable `pk_...` n'est pas utilisée : la page de paiement est hébergée par Stripe.

Les clés ne figurent jamais dans le dépôt ni dans le code envoyé au navigateur. `.env.example` liste seulement leurs noms.

## Google Analytics 4

L'identifiant de mesure est dans `public/assets/js/app.js` :

```js
var GA_MEASUREMENT_ID = 'G-N6JFV15RL5';
```

Le script de Google n'est chargé qu'après un clic sur « Accepter » dans le bandeau cookies.
S'il est remis à `G-XXXXXXXXXX`, rien n'est chargé.

## Changer un prix, une taille ou les frais de livraison

Tout est dans `public/assets/js/catalog.js`, lu à la fois par le navigateur et par les fonctions de paiement. Après une modification :

```bash
npm run sync   # réécrit les prix (pages, données structurées, llms.txt, flux) et la version des scripts et styles
npm test       # vérifie le site et les fonctions
```

`SHIPPING_EUR` fixe les frais de livraison (0 pour une livraison offerte). `DELIVERY_MODES` liste les modes de remise proposés à la commande : livraison ou retrait gratuit au dépôt de Noisy-le-Grand (`PICKUP_PLACE`), choix obligatoire sur la page de commande.

À lancer aussi après toute modification d'un fichier de `public/assets/js` ou `public/assets/css` : leur adresse porte une empreinte (`?v=`), sans quoi les visiteurs gardent l'ancienne version plusieurs heures.

## Paiement

```
Formulaire  ->  create-payment  ->  page Stripe Checkout    ->  merci.html  ->  check-payment
                                              |                                      |
                                              v                                      v
                                    webhook (facultatif)  ->  e-mails Brevo (vendeur + client), une seule fois
```

- `/api/create-payment` (`netlify/lib/create-payment.js`) valide le modèle, la taille et les coordonnées, recalcule le prix à partir du catalogue et refuse tout montant qui ne correspond pas, puis crée la session Stripe Checkout avec une référence de commande courte (`IPG-AAMMJJ-XXXXX`), valable une heure. La page de paiement ouverte juste avant par le même navigateur est fermée ; si elle est déjà payée, la nouvelle commande est refusée une fois avec un message.
- `netlify/functions/check-payment.js` renvoie l'état de la session et un récapitulatif sans donnée personnelle pour `merci.html`. Si le paiement est confirmé, il envoie aussi les e-mails qui ne sont pas encore partis (`netlify/lib/notify.js`).
- `netlify/functions/webhook.js` (facultatif) reçoit l'événement de Stripe, vérifie sa signature si `STRIPE_WEBHOOK_SECRET` est définie, relit la session chez Stripe avec la clé secrète et n'envoie les deux e-mails que si elle est payée (ni remboursée en totalité ni contestée). Chaque envoi est noté dans les métadonnées du paiement Stripe : si un e-mail échoue, la fonction répond 500, Stripe rappelle le webhook et seul l'e-mail manquant repart. Une réservation (`mail_envoi`) évite les doublons quand le webhook et `merci.html` arrivent en même temps.
- `/api/admin-orders` (`netlify/lib/admin-orders.js`) liste les commandes pour `/admin`, en lecture seule ; la connexion dure deux heures.
- L'e-mail au vendeur a pour objet `[iPoolGoFrance.fr] Nouvelle commande iPoolGo France payée : ...`.

`create-payment` n'accepte que les requêtes venant du site (en-tête `Origin`). Les deux fonctions sous `/api/` ont une limite par adresse IP (`rateLimit` dans `netlify/functions/*.mjs`), complétée par une règle Cloudflare sur `/api/`.

## Référencement

- Flux Google Merchant Center : https://ipoolgofrance.fr/google-shopping.xml (une ligne par modèle et par taille, régénéré par `npm run sync`).
- `sitemap.xml`, `robots.txt` et `llms.txt` sont dans `public/`.
- IndexNow : après une mise en ligne, signalez les pages aux moteurs compatibles.

  ```bash
  node scripts/ping-indexnow.js
  ```

  La clé est le fichier `public/befe38625b65ae77d0f4fb473575050d.txt`. Elle est publique par conception.

## Tests

```bash
npm test
```

Les tests n'ont besoin que de Node.js 22 ou plus (24 en production). Ils vérifient les sept pages (liens, images, balises, données structurées, flux, sitemap) et simulent Stripe et Brevo pour les fonctions : prix recalculé côté serveur, montant falsifié refusé, webhook ignoré tant que Stripe ne confirme pas le paiement.

## Aperçu en local

```bash
python3 -m http.server 8080 --directory public
```

Les pages s'affichent sur http://localhost:8080. Le paiement ne fonctionne qu'une fois le site déployé sur Netlify, ou avec `netlify dev`.

## Arborescence

```
public/                              tout ce qui est mis en ligne
  index.html                         accueil, modèles, avis
  commande.html                      page de commande : forme, taille, coordonnées, paiement
  piscine-*.html, comparatif-*.html  fiches des deux modèles, comparatif
  qui-sommes-nous.html, cgv.html, mentions-legales.html
  merci.html, 404.html, admin.html   retour de paiement, page introuvable, administration
  assets/js/catalog.js               modèles, tailles, prix (source unique)
  assets/js/app.js, admin.js         sélecteur, formulaire, cookies, retour de paiement ; administration
  assets/css/, images/, fonts/       styles, images et polices
netlify/functions/                   points d'entrée : create-payment, admin-orders, check-payment, webhook
netlify/lib/                         code des fonctions (Stripe, Brevo, e-mails)
scripts/sync-catalog.js              recopie le catalogue dans les pages et les flux, versionne scripts et styles
scripts/ping-indexnow.js             envoi des URL à IndexNow
tests/                               tests automatiques
```
