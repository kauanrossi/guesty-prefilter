/**
 * Guarda os segredos dos webhooks da Guesty (Svix), vindos de duas fontes:
 *
 * 1. Planilha do Google (SECRETS_SHEET_ID no .env): colunas "accountId" e
 *    "WebhookSecret". E relida a cada SECRETS_REFRESH_MINUTES (padrao 5), entao
 *    subconta nova = linha nova na planilha, sem reiniciar o servidor.
 *    A planilha precisa estar como "qualquer pessoa com o link pode ver".
 *    Colunas opcionais "Check-in Realizado" e "Dados do hospede": IDs dos custom
 *    fields da reserva naquela conta (usados pelo filter.js).
 * 2. .env (GUESTY_WEBHOOK_SECRETS em JSON e/ou GUESTY_WEBHOOK_SECRET): plano B,
 *    sempre somado aos da planilha.
 *
 * Se a leitura da planilha falhar, continua usando a ultima lista que deu certo.
 */

const SHEET_ID = (process.env.SECRETS_SHEET_ID || '').trim();
const SHEET_GID = (process.env.SECRETS_SHEET_GID || '0').trim();
const REFRESH_MINUTES = Number(process.env.SECRETS_REFRESH_MINUTES || 5);

let sheetSecrets = new Map(); // accountId -> secret
let fieldsByAccount = new Map(); // accountId -> { checkinFieldId, guestDataFieldId }
const envSecrets = loadEnvSecrets();

// "Check-in Realizado" -> "checkinrealizado", "Dados do hóspede" -> "dadosdohospede"
function normalizeHeader(h) {
  return String(h || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** IDs dos custom fields "Check-in Realizado" e "Dados do hospede" daquela conta (ou nulls). */
function getCustomFieldIds(accountId) {
  return fieldsByAccount.get(accountId) || { checkinFieldId: null, guestDataFieldId: null };
}

function loadEnvSecrets() {
  const map = new Map();
  if (process.env.GUESTY_WEBHOOK_SECRETS) {
    try {
      for (const [id, secret] of Object.entries(JSON.parse(process.env.GUESTY_WEBHOOK_SECRETS))) {
        if (secret) map.set(`env:${id}`, String(secret).trim());
      }
    } catch (err) {
      console.error('[secrets] GUESTY_WEBHOOK_SECRETS nao e um JSON valido:', err.message);
    }
  }
  if (process.env.GUESTY_WEBHOOK_SECRET) {
    map.set('env:legado', process.env.GUESTY_WEBHOOK_SECRET.trim());
  }
  return map;
}

// CSV simples com suporte a aspas ("a,b" e "" dentro de aspas)
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function refreshFromSheet() {
  if (!SHEET_ID) return;
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`;
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.includes('text/csv')) {
      throw new Error(`HTTP ${res.status} (${type || 'sem content-type'}) - a planilha esta compartilhada por link?`);
    }
    const [header = [], ...rows] = parseCsv(await res.text());
    const norm = header.map(normalizeHeader);
    const col = (...names) => norm.findIndex((h) => names.includes(h));
    const iId = col('accountid');
    const iSecret = col('webhooksecret');
    // IDs dos custom fields da reserva (variam por conta). Opcionais.
    const iCheckin = col('checkinrealizado');
    const iGuestData = col('dadosdohospede', 'dadoshospede', 'dadoshospedes', 'dadosdoshospedes');
    if (iId < 0 || iSecret < 0) {
      throw new Error('colunas "accountId" e "WebhookSecret" nao encontradas no cabecalho');
    }

    const next = new Map();
    const nextFields = new Map();
    const cell = (r, i) => (i >= 0 ? (r[i] || '').trim() : '');
    for (const r of rows) {
      const id = cell(r, iId);
      if (!id) continue;
      const secret = cell(r, iSecret);
      if (secret) next.set(id, secret);
      nextFields.set(id, {
        checkinFieldId: cell(r, iCheckin) || null,
        guestDataFieldId: cell(r, iGuestData) || null,
      });
    }
    if (next.size === 0) {
      throw new Error('nenhuma linha com accountId e WebhookSecret preenchidos');
    }
    fieldsByAccount = nextFields;

    const mudou =
      next.size !== sheetSecrets.size || [...next].some(([id, s]) => sheetSecrets.get(id) !== s);
    sheetSecrets = next;
    if (mudou) console.log(`[secrets] planilha carregada: ${next.size} subconta(s)`);
  } catch (err) {
    console.error(
      `[secrets] falha ao ler a planilha: ${err.message}. Mantendo ${sheetSecrets.size} segredo(s) da ultima leitura.`
    );
  }
}

/** Todos os segredos validos agora (planilha + .env, sem repetir). */
function getAllSecrets() {
  return [...new Set([...sheetSecrets.values(), ...envSecrets.values()])].filter(Boolean);
}

/** Primeira leitura (o servidor espera por ela) e agenda as proximas. */
async function initSecrets() {
  await refreshFromSheet();
  if (SHEET_ID && REFRESH_MINUTES > 0) {
    setInterval(refreshFromSheet, REFRESH_MINUTES * 60 * 1000).unref();
  }
  console.log(
    `[secrets] ${getAllSecrets().length} segredo(s) ativo(s) ` +
      `(planilha: ${SHEET_ID ? sheetSecrets.size : 'desligada'}, .env: ${envSecrets.size})`
  );
}

module.exports = { initSecrets, getAllSecrets, getCustomFieldIds, refreshFromSheet, parseCsv };
