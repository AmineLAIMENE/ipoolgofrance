// GET et POST /api/admin-orders : la logique est dans netlify/lib/admin-orders.js.
// Limite par adresse IP et par domaine, appliquée par Netlify avant l'exécution (réponse 429).
import admin from '../lib/admin-orders.js';
import http from '../lib/http.js';

export default (request) => http.respond(admin.handler, request);

export const config = {
  path: '/api/admin-orders',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
