'use strict';

// Fait tourner un gestionnaire classique (event -> { statusCode, headers, body }) dans une
// fonction Netlify à la norme Web (Request -> Response), seule forme qui accepte `rateLimit`.
async function respond(handler, request) {
  const result = await handler({
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers),
    queryStringParameters: Object.fromEntries(new URL(request.url).searchParams),
    body: await request.text(),
    isBase64Encoded: false
  });
  return new Response(result.body, { status: result.statusCode, headers: result.headers });
}

module.exports = { respond };
