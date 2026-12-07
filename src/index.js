require('dotenv').config();
const express = require('express');
const { verifyGuestySignature } = require('./verifySignature');
const { shouldForward } = require('./filter');
const { Dedupe } = require('./dedupe');
const { initSecrets } = require('./secretsStore');

const PORT = process.env.PORT || 3000;
const MAKE_WEBHOOK_URL = process.env.MAKE_WEBHOOK_URL;
//const GUESTY_WEBHOOK_SECRET = process.env.GUESTY_WEBHOOK_SECRET;
// Enquanto calibra o filtro: loga a decisão mas encaminha TUDO mesmo assim.
const LOG_ONLY = process.env.LOG_ONLY === 'true';

if (!MAKE_WEBHOOK_URL) {
  console.error('MAKE_WEBHOOK_URL não configurado. Defina no .env antes de subir o serviço.');
  process.exit(1);
}

const app = express();
const dedupe = new Dedupe();

// Precisamos do corpo bruto (raw) para validar a assinatura HMAC antes do parse.
app.use(
  express.json({
    limit: process.env.BODY_LIMIT || '5mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

app.get('/health', (_req, res) => res.status(200).json({ ok: true }));

app.post('/webhooks/guesty/reservation-updated', async (req, res) => {
  const isValid = await verifyGuestySignature(req.rawBody, req.headers);
  
  if (!isValid) {
    console.warn('[webhook] assinatura inválida — descartando requisição');
    return res.status(401).json({ error: 'invalid signature' });
  }

  // Responde rápido pra Guesty não re-tentar por timeout; processamento
  // aqui é só leitura de campos do payload, então é seguro fazer antes.
  res.status(200).json({ received: true });

  try {
    const payload = req.body;
    const eventId = payload?.meta?.eventId;
    const reservationId = payload?.reservation?._id;

    if (dedupe.isDuplicate(eventId)) {
      console.log(`[webhook] evento duplicado ignorado: ${eventId} (reserva ${reservationId})`);
      return;
    }

    const decision = shouldForward(payload);

    console.log(
      `[webhook] reserva=${reservationId} eventId=${eventId} forward=${decision.forward} kind=${decision.kind || 'none'} motivo="${decision.reason}"`
    );

    if (decision.forward || LOG_ONLY) {
      await forwardToMake({
      ...payload,
      prefilter: { kind: decision.kind || 'none', ...(decision.details || {}) },
    });
    }
  } catch (err) {
    // Como já respondemos 200 pra Guesty, um erro aqui não deve gerar retry
    // dela. Logamos para investigar e, se for crítico, alertar separadamente.
    console.error('[webhook] erro processando evento:', err);
  }
});

async function forwardToMake(payload) {
  const response = await fetch(MAKE_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Make retornou status ${response.status}`);
  }
}

// Carrega os segredos (planilha + .env) antes de aceitar webhooks
initSecrets().then(() => {
  app.listen(PORT, () => {
    console.log(`guesty-prefilter ouvindo na porta ${PORT} (LOG_ONLY=${LOG_ONLY})`);
  });
});