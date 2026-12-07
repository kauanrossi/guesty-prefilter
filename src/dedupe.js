/**
 * Deduplicação simples em memória, por eventId, com TTL.
 *
 * Isso cobre reentregas da Guesty e os múltiplos webhooks que o legado
 * pode gerar para a mesma alteração. Para múltiplas instâncias do serviço
 * atrás de um load balancer, troque isto por Redis (SET NX + EX).
 */
class Dedupe {
  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
    this.seen = new Map(); // eventId -> timestamp de expiração
  }

  /**
   * Retorna true se o evento já foi visto (deve ser ignorado).
   * Marca como visto se ainda não estava.
   */
  isDuplicate(eventId) {
    if (!eventId) return false; // sem eventId, não dá pra deduplicar — deixa passar

    this._sweep();

    if (this.seen.has(eventId)) {
      return true;
    }

    this.seen.set(eventId, Date.now() + this.ttlMs);
    return false;
  }

  _sweep() {
    const now = Date.now();
    for (const [id, expiresAt] of this.seen) {
      if (expiresAt <= now) this.seen.delete(id);
    }
  }
}

module.exports = { Dedupe };