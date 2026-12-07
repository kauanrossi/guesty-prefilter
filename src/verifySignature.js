let Webhook;

function loadSecrets() {
  const secrets = [];

  if (process.env.GUESTY_WEBHOOK_SECRETS) {
    try {
      secrets.push(...Object.values(JSON.parse(process.env.GUESTY_WEBHOOK_SECRETS)));
    } catch (err) {
      console.error('[verifySignature] GUESTY_WEBHOOK_SECRETS não é um JSON válido:', err.message);
    }
  }
  // Compatibilidade com o formato antigo (um único segredo)
  if (process.env.GUESTY_WEBHOOK_SECRET) {
    secrets.push(process.env.GUESTY_WEBHOOK_SECRET);
  }
  return secrets.map((s) => s.trim()).filter(Boolean);
}

const SECRETS = loadSecrets();
console.log(`[verifySignature] ${SECRETS.length} segredo(s) de webhook carregado(s)`);

async function verifyGuestySignature(rawBody, headers) {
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