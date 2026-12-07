/**
 * Mapa de accountId (Guesty) -> segredo do webhook (Svix), pra suportar
 * várias subcontas apontando pro mesmo endpoint, cada uma com o seu
 * GUESTY_WEBHOOK_SECRET.
 *
 * Configure via GUESTY_WEBHOOK_SECRETS no .env, como um JSON de
 * accountId -> secret:
 *
 *   GUESTY_WEBHOOK_SECRETS={"<accountId-conta-a>":"whsec_conta_a","<accountId-conta-b>":"whsec_conta_b","<accountId-conta-c>":"whsec_conta_c"}
 *
 * O accountId de cada subconta aparece em data.accountId nos eventos que
 * ela manda — rode uma vez com LOG_ONLY=true pra cada subconta e pegue o
 * valor no payload. Exemplo:
 *   "<accountId-conta-a>".
 */

function parseSecretsMap() {
  const raw = process.env.GUESTY_WEBHOOK_SECRETS;

  if (!raw) {
    return new Map();
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`GUESTY_WEBHOOK_SECRETS não é um JSON válido: ${err.message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('GUESTY_WEBHOOK_SECRETS precisa ser um objeto { "accountId": "secret" }');
  }

  return new Map(Object.entries(parsed));
}

const secretsByAccountId = parseSecretsMap();

// Compatibilidade com o setup antigo (uma conta só, um segredo só). Se
// GUESTY_WEBHOOK_SECRET ainda estiver definido, ele vale como fallback
// pra accountId que não estejam no mapa novo — útil durante a migração.
const legacySecret = process.env.GUESTY_WEBHOOK_SECRET || null;

function getSecretForAccount(accountId) {
  if (accountId && secretsByAccountId.has(accountId)) {
    return secretsByAccountId.get(accountId);
  }
  return legacySecret || undefined;
}

// true assim que pelo menos um segredo (mapa novo ou legado) estiver
// configurado — usado pra decidir se accountId desconhecido deve ser
// rejeitado (produção) ou só deixado passar com aviso (setup inicial
// sem nenhum segredo configurado ainda).
function hasAnySecretConfigured() {
  return secretsByAccountId.size > 0 || Boolean(legacySecret);
}

module.exports = { getSecretForAccount, hasAnySecretConfigured, secretsByAccountId };