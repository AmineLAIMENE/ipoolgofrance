// POST /api/create-payment : la logique est dans netlify/lib/create-payment.js.
// Limite par adresse IP et par domaine, appliquée par Netlify avant l'exécution (réponse 429).
import payment from '../lib/create-payment.js';
import http from '../lib/http.js';

export default (request) => http.respond(payment.handler, request);

export const config = {
  path: '/api/create-payment',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
