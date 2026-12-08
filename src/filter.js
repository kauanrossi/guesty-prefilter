/**
 * Decide se um evento reservation.updated deve ser encaminhado ao Make.
 * Usa payload.reservation (depois) e payload.reservationBefore (antes).
 *
 *  - "canceled":       status passou para canceled AGORA e check-in <= agora.
 *  - "early_checkout": hóspede já fez check-in (check-in <= agora), reserva não
 *                      cancelada e a data de checkout DIMINUIU (ex.: 18/10 -> 15/10).
 *
 * Nos dois casos, se o hóspede NÃO entrou no imóvel (custom field "Check-in
 * Realizado" não marcado E "Dados do hospede" vazio), não encaminha: não há
 * bloqueio a fazer. Os IDs desses campos variam por conta e vêm da planilha;
 * conta sem IDs na planilha continua bloqueando como antes.
 */

const { getCustomFieldIds } = require('./secretsStore');

const TZ = process.env.GUESTY_TIMEZONE || 'America/Sao_Paulo';
const EARLY_CHECKOUT_ENABLED = process.env.EARLY_CHECKOUT_ENABLED !== 'false';

// false = ignora a checagem de check-in/dados do hóspede
const REQUIRE_GUEST_ENTRY = process.env.REQUIRE_GUEST_ENTRY !== 'false';

const ACCEPTED_EVENTS = (process.env.GUESTY_ACCEPTED_EVENTS || 'reservation.updated')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** Relógio de parede local (YYYY-MM-DDTHH:mm) de um instante real (UTC), no fuso do imóvel. */
function wallClock(input) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(input));
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

/**
 * Check-in/checkout como relógio de parede local.
 * Prioridade: stay[0].eta/etd (já é local) -> data localizada + horário planejado
 * -> checkIn/checkOut da raiz (UTC real, convertido pro fuso).
 */
function stayWall(r, which) {
  const isIn = which === 'in';
  const fromStay = r?.stay?.[0]?.[isIn ? 'eta' : 'etd'];
  if (fromStay) return String(fromStay).slice(0, 16);

  const date = isIn ? r?.checkInDateLocalized : r?.checkOutDateLocalized;
  const time = isIn ? r?.plannedArrival : r?.plannedDeparture;
  if (date) return `${date}T${time || (isIn ? '00:00' : '23:59')}`;

  const root = isIn ? r?.checkIn : r?.checkOut;
  return root ? wallClock(root) : null;
}

function addDaysISO(yyyyMmDd, days) {
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function checkCanceled({ after, before, nowWall }) {
  const status = String(after.status || '').toLowerCase();
  const prevStatus = String(before?.status || '').toLowerCase();

  if (status !== 'canceled') {
    return { forward: false, reason: `status "${status}" não é canceled` };
  }
  // Só vale se acabou de ser cancelada (evita reencaminhar updates posteriores).
  if (before && prevStatus === 'canceled') {
    return { forward: false, reason: 'já estava cancelada antes' };
  }

  const checkInWall = stayWall(after, 'in');
  if (!checkInWall) return { forward: false, reason: 'cancelada sem checkIn no payload' };

  if (checkInWall > nowWall) {
    return {
      forward: false,
      reason: `cancelada antes do check-in (check-in ${checkInWall} > agora ${nowWall})`,
    };
  }

  const checkIn = after.checkInDateLocalized || checkInWall.slice(0, 10);
  const checkOut = after.checkOutDateLocalized || stayWall(after, 'out')?.slice(0, 10);
  if (!checkOut) return { forward: false, reason: 'cancelada sem checkOut no payload' };

  // Bloqueia de hoje (ou do check-in, se for depois) até a última noite.
  // Dias que já passaram não precisam de bloqueio.
  const today = nowWall.slice(0, 10);
  const blockFrom = checkIn > today ? checkIn : today;
  const blockTo = addDaysISO(checkOut, -1);
  if (blockFrom > blockTo) {
    return {
      forward: false,
      reason: `cancelada pós check-in, mas não sobra noite para bloquear (hoje ${today}, checkout ${checkOut})`,
    };
  }

  return {
    forward: true,
    kind: 'canceled',
    reason: `cancelada pós check-in (check-in ${checkInWall} <= agora ${nowWall}), bloquear ${blockFrom} a ${blockTo}`,
    details: { checkIn, checkOut, blockFrom, blockTo },
  };
}

function checkEarlyCheckout({ after, before, nowWall }) {
  if (!EARLY_CHECKOUT_ENABLED) return { forward: false, reason: 'early checkout desabilitado' };
  if (!before) return { forward: false, reason: 'sem reservationBefore para comparar' };

  const status = String(after.status || '').toLowerCase();
  if (status === 'canceled') return { forward: false, reason: 'reserva cancelada' };

  const checkInWall = stayWall(after, 'in');
  if (!checkInWall) return { forward: false, reason: 'sem checkIn no payload' };
  if (checkInWall > nowWall) {
    return { forward: false, reason: `check-in ${checkInWall} ainda não ocorreu (agora ${nowWall})` };
  }

  const newOut = after.checkOutDateLocalized || stayWall(after, 'out')?.slice(0, 10);
  const oldOut = before.checkOutDateLocalized || stayWall(before, 'out')?.slice(0, 10);

  if (!newOut || !oldOut) return { forward: false, reason: 'sem data de checkout antes/depois' };
  if (newOut === oldOut) return { forward: false, reason: `checkout não mudou (${newOut})` };
  if (newOut > oldOut) {
    return { forward: false, reason: `checkout aumentou (${oldOut} -> ${newOut})` };
  }

  return {
    forward: true,
    kind: 'early_checkout',
    reason: `checkout diminuiu ${oldOut} -> ${newOut}, bloquear ${addDaysISO(newOut, 1)}`,
    details: {
      previousCheckOut: oldOut,
      newCheckOut: newOut,
      blockFrom: addDaysISO(newOut, 0),
      blockTo: addDaysISO(oldOut, -1),
    },
  };
}

/** Valor de um custom field da RESERVA (não confundir com listing.customFields). */
function customFieldValue(r, fieldId) {
  if (!fieldId || !Array.isArray(r?.customFields)) return undefined;
  return r.customFields.find((f) => f?.fieldId === fieldId)?.value;
}

function isTruthy(v) {
  if (v === true) return true;
  return ['true', 'sim', 'yes', '1'].includes(String(v ?? '').trim().toLowerCase());
}

/**
 * O hóspede entrou no imóvel? Considera que entrou se:
 *  - "Check-in Realizado" = sim, ou guestStay.status = checked_in (nativo da Guesty), ou
 *  - "Dados do hospede" preenchido.
 * Campo ausente = não feito / vazio.
 */
function guestEntry(r) {
  const { checkinFieldId, guestDataFieldId } = getCustomFieldIds(r?.accountId);
  const checkinField = isTruthy(customFieldValue(r, checkinFieldId));
  const checkinNative = String(r?.guestStay?.status || '').toLowerCase() === 'checked_in';
  const guestData = String(customFieldValue(r, guestDataFieldId) ?? '').trim() !== '';

  const entered = checkinField || checkinNative || guestData;
  const fontes = [
    `checkin=${checkinFieldId ? checkinField : 'sem-id'}`,
    `guestStay=${r?.guestStay?.status || 'vazio'}`,
    `dados=${guestDataFieldId ? (guestData ? 'preenchido' : 'vazio') : 'sem-id'}`,
  ].join(' ');
  return { entered, fontes };
}

function applyGuestEntry(decision, after) {
  if (!decision.forward || !REQUIRE_GUEST_ENTRY) return decision;
  // Conta sem os IDs na planilha: mantém o comportamento antigo (bloqueia),
  // pra não deixar de bloquear por falta de configuração.
  const ids = getCustomFieldIds(after?.accountId);
  if (!ids.checkinFieldId && !ids.guestDataFieldId) {
    return { ...decision, reason: `${decision.reason} | conta sem IDs dos custom fields na planilha, checagem do hóspede ignorada` };
  }
  const { entered, fontes } = guestEntry(after);
  if (entered) return { ...decision, reason: `${decision.reason} | hóspede entrou (${fontes})` };
  return {
    forward: false,
    kind: 'none',
    reason: `${decision.kind}: hóspede não entrou, sem bloqueio (${fontes})`,
  };
}

function shouldForward(payload) {
  const event = payload?.event;
  if (!ACCEPTED_EVENTS.includes(event)) {
    return { forward: false, kind: 'none', reason: `evento ignorado (${event})` };
  }

  const after = payload?.reservation;
  const before = payload?.reservationBefore;
  if (!after) return { forward: false, kind: 'none', reason: 'payload sem reservation' };

  const nowWall = wallClock(Date.now());
  const ctx = { after, before, nowWall };

  const canceled = checkCanceled(ctx);
  if (canceled.forward) return applyGuestEntry(canceled, after);

  const early = checkEarlyCheckout(ctx);
  if (early.forward) return applyGuestEntry(early, after);

  return {
    forward: false,
    kind: 'none',
    reason: `cancel: ${canceled.reason} | early: ${early.reason}`,
  };
}

module.exports = { shouldForward, guestEntry };