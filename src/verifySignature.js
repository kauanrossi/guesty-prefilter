const { getAllSecrets } = require('./secretsStore');

let Webhook;

async function verifyGuestySignature(rawBody, headers) {
  // Lista sempre atualizada: planilha (relida periodicamente) + .env
  const SECRETS = getAllSecrets();
  if (SECRETS.length === 0) {
    console.error('[verifySignature] nenhum segredo configurado — rejeitando');
    return false;
  }

  if (!Webhook) {
    ({ Webhook } = await import('svix'));
  }

  const body = rawBody.toString();
  const svixHeaders = {
    'svix-id': headers['svix-id'],
    'svix-timestamp': headers['svix-timestamp'],
    'svix-signature': headers['svix-signature'],
  };

  for (const secret of SECRETS) {
    try {
      new Webhook(secret).verify(body, svixHeaders);
      return true;
    } catch (_) {
      // tenta o próximo segredo
    }
  }

  console.error('[verifySignature] nenhum segredo validou a assinatura');
  return false;
}

module.exports = { verifyGuestySignature };