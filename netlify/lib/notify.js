'use strict';

// Envoi des deux e-mails d'une commande payée (vendeur et client), partagé par
// le webhook Stripe et par check-payment (retour du client sur merci.html).
// Le webhook est donc facultatif : sans lui, les e-mails partent dès que le
// client revient sur la page de confirmation.
//
// Sans base de données, tout est noté dans les métadonnées du PaymentIntent Stripe :
// - mail_vendeur, mail_client : date d'envoi. Un e-mail déjà noté ne repart pas.
// - mail_envoi : réservation posée avant l'envoi. Le webhook et merci.html arrivent souvent au même
//   moment : la clé d'idempotence de Stripe n'accepte qu'une réservation, l'autre appel s'efface.
//   Une réservation abandonnée (fonction interrompue) est reprise après LOCK_MS.
// - mail_*_essai : change après un refus de Brevo, pour que l'essai suivant ait une nouvelle clé.
// En cas de doute (réservation impossible, Stripe en panne), l'e-mail part quand même : mieux vaut un
// doublon qu'une commande sans e-mail. Brevo écarte en plus un même envoi répété (idempotencyKey).

const crypto = require('crypto');
const { ORDER_SOURCE, ApiError, stripe, sendEmail } = require('./shared.js');
const { sellerEmail, customerEmail } = require('./emails.js');

const FLAGS = { seller: 'mail_vendeur', customer: 'mail_client' };
const LOCK_FLAG = 'mail_envoi';
const LOCK_MS = 2 * 60 * 1000;
// Au-delà, une réservation restée sans suite chez Stripe (erreur 500 mémorisée) peut être retentée.
const LOCK_KEY_MS = 10 * 60 * 1000;

// Adresse du vendeur : elle reçoit les commandes et les réponses des clients (replyTo).
const DEFAULT_EMAIL = 'contact@gigifrance.fr';
// Expéditeur sur le domaine du site, authentifié dans Brevo : le domaine gigifrance.fr en
// expéditeur est refusé par IONOS (liste Spamhaus). Personne ne lit cette boîte.
const DEFAULT_SENDER = 'noreply@ipoolgofrance.fr';
// Les variables d'environnement SELLER_EMAIL et SENDER_EMAIL les remplacent si besoin.

function emailEnv() {
  return {
    SELLER_EMAIL: (process.env.SELLER_EMAIL || '').trim() || DEFAULT_EMAIL,
    SENDER_EMAIL: (process.env.SENDER_EMAIL || '').trim() || DEFAULT_SENDER
  };
}

// Réserve l'envoi. Renvoie 'busy' si un autre appel s'en occupe, sinon les métadonnées à jour.
async function reserve(payment, caller) {
  const metadata = payment.metadata;
  const previous = metadata[LOCK_FLAG] || '';
  const since = /^(\d+)-/.exec(previous);
  const now = Date.now();
  if (since && now - Number(since[1]) < LOCK_MS) return 'busy';

  const key = ['ipoolgo-mail', payment.intentId, previous || 'premier', Math.floor(now / LOCK_KEY_MS)].join('-');
  const value = `${now}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const intent = await stripe('POST', `/payment_intents/${payment.intentId}`, { metadata: { [LOCK_FLAG]: value } }, key);
    return Object.assign({}, metadata, intent.metadata);
  } catch (error) {
    // Même clé avec une autre valeur : l'autre appel a réservé (400) ou est en train de le faire (409).
    if (error instanceof ApiError && (error.status === 409 || error.code === 'idempotency_error')) return 'busy';
    console.warn(`${caller} : réservation des e-mails impossible pour ${payment.id}, envoi quand même,`, error.message);
    return metadata;
  }
}

// UUID stable pour un e-mail donné : Brevo n'envoie pas deux fois la même clé.
function emailKey(payment, flag, attempt) {
  const hex = crypto.createHash('sha256').update(`${payment.intentId}\n${flag}\n${attempt || ''}`).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}

async function sendOnce(message) {
  try {
    await sendEmail(message);
  } catch (error) {
    // Clé déjà reçue par Brevo : l'e-mail est parti lors d'un appel précédent.
    if (error instanceof ApiError && error.code === 'duplicate_parameter') return;
    throw error;
  }
}

// Renvoie 'ignored' (rien à envoyer), 'sent' (tout est parti ou l'était déjà), 'busy' (un autre
// appel est en train d'envoyer), 'config' (clé Brevo absente) ou 'failed' (au moins un échec).
async function notifyOrder(payment, caller) {
  if (payment.status !== 'paid' || !payment.intentId) return 'ignored';
  if (payment.metadata.source !== ORDER_SOURCE) return 'ignored';

  // Un appel tardif après un remboursement total ou une contestation n'envoie rien.
  if (payment.refunded || payment.disputed) return 'ignored';

  const all = [
    { flag: FLAGS.seller, build: sellerEmail },
    { flag: FLAGS.customer, build: customerEmail }
  ];
  if (all.every((message) => payment.metadata[message.flag])) return 'sent';

  if (!process.env.BREVO_API_KEY) {
    console.error(`${caller} : BREVO_API_KEY absente, e-mails non envoyés pour`, payment.id);
    return 'config';
  }

  const metadata = await reserve(payment, caller);
  if (metadata === 'busy') return 'busy';
  const messages = all.filter((message) => !metadata[message.flag]);
  if (messages.length === 0) return 'sent';

  const env = emailEnv();
  const results = await Promise.allSettled(messages.map((message) => {
    const headers = { idempotencyKey: emailKey(payment, message.flag, metadata[`${message.flag}_essai`]) };
    return sendOnce(Object.assign({}, message.build(payment, env), { headers }));
  }));

  const marks = {};
  let failed = false;
  results.forEach((result, index) => {
    const flag = messages[index].flag;
    if (result.status === 'fulfilled') {
      marks[flag] = new Date().toISOString();
      return;
    }
    failed = true;
    // Refus explicite de Brevo : rien n'est parti. Sans réponse (délai), la clé reste la même.
    if (result.reason instanceof ApiError) marks[`${flag}_essai`] = crypto.randomBytes(6).toString('hex');
    console.error(`${caller} : envoi ${flag} en échec pour ${payment.id},`, result.reason && result.reason.message);
  });
  // Réservation levée tout de suite : le prochain appel réessaie sans attendre LOCK_MS.
  if (failed) marks[LOCK_FLAG] = `libre-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

  try {
    // Stripe fusionne les métadonnées : seules les nouvelles clés sont envoyées.
    await stripe('POST', `/payment_intents/${payment.intentId}`, { metadata: marks });
  } catch (error) {
    console.warn(`${caller} : marquage des e-mails impossible pour ${payment.id},`, error.message);
  }

  return failed ? 'failed' : 'sent';
}

module.exports = { FLAGS, DEFAULT_EMAIL, DEFAULT_SENDER, emailEnv, notifyOrder };
