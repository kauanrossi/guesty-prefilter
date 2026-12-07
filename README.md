# guesty-prefilter

Serviço leve que recebe os webhooks `reservation.updated.v2` da Guesty,
descarta em milissegundos tudo que não é candidato a bloqueio de reserva
(cancelada pós check-in), e só encaminha os casos relevantes para o
cenário do Make.

## Como funciona

```
Guesty (reservation.updated.v2)
        │
        ▼
guesty-prefilter  ──► valida assinatura ──► dedup por eventId ──► filtra por status/subType
        │
        ▼ (só o que passa no filtro)
   Make (Webhook → Google Sheets → HTTP)
```

A lógica de filtro está isolada em `src/filter.js` — ajuste
`GUESTY_RELEVANT_STATUSES` / `GUESTY_RELEVANT_SUBTYPES` no `.env` sem
precisar mexer em código.

## Múltiplas subcontas Guesty

O serviço aceita eventos de várias subcontas no mesmo endpoint
(`/webhooks/guesty/reservation-updated`), diferenciando pelo `accountId`
que vem em `data.accountId` no payload. Cada subconta tem seu próprio
`GUESTY_WEBHOOK_SECRET` na Guesty, então configure um mapa no `.env`:

```
GUESTY_WEBHOOK_SECRETS={"<accountId-conta-a>":"whsec_...","<accountId-conta-b>":"whsec_...","<accountId-conta-c>":"whsec_..."}
```

Pra descobrir o `accountId` de cada subconta, rode o serviço com
`LOG_ONLY=true`, deixe um evento de teste chegar de cada conta e olhe o
campo `data.accountId` no payload (ou o `accountId=...` que aparece no
log `[webhook] conta=...`).

Assim que houver pelo menos uma entrada em `GUESTY_WEBHOOK_SECRETS`, um
evento com `accountId` que não esteja no mapa é rejeitado com `401`
(mesmo antes de checar a assinatura) — evita processar eventos de contas
que vocês não configuraram por engano.

Todas as subcontas encaminham pra mesma `MAKE_WEBHOOK_URL`.

## Rodando local

```bash
cp .env.example .env
# edite o .env com MAKE_WEBHOOK_URL e GUESTY_WEBHOOK_SECRET
npm install
npm run dev
```

Health check: `GET http://localhost:3000/health`

### Testando com tráfego real da Guesty (sem tocar em produção)

1. Exponha o serviço local com ngrok ou Cloudflare Tunnel:
   ```bash
   ngrok http 3000
   ```
2. Na Guesty, cadastre uma **segunda** assinatura de webhook (em paralelo
   à que já vai direto pro Make) apontando para
   `https://SEU-SUBDOMINIO.ngrok.io/webhooks/guesty/reservation-updated`,
   só para o evento `reservation.updated.v2`.
3. Deixe `LOG_ONLY=true` no `.env` — assim você vê nos logs a decisão do
   filtro para cada evento real, sem afetar o fluxo atual que já roda
   direto no Make.
4. Compare os logs (`forward=true`) com os ~100 casos/mês que hoje o
   Make efetivamente processa. Ajuste `filter.js` até bater.

## Indo para produção

1. Build da imagem:
   ```bash
   docker build -t guesty-prefilter .
   ```
2. Suba no servidor da empresa com as variáveis de ambiente reais e
   `LOG_ONLY=false`:
   ```bash
   docker run -d \
     --name guesty-prefilter \
     --restart unless-stopped \
     -p 3000:3000 \
     --env-file .env \
     guesty-prefilter
   ```
3. Coloque atrás do reverse proxy/TLS que a empresa já usa.
4. Só depois de validar em paralelo por alguns dias, troque a URL do
   webhook principal na Guesty (a que hoje aponta direto pro Make) para
   apontar para este serviço, e desative a assinatura de teste.

## Escalando para múltiplas instâncias

A deduplicação (`src/dedupe.js`) hoje é em memória — funciona com uma
única instância. Se for rodar atrás de um load balancer com mais de uma
réplica, troque por Redis (`SET eventId NX EX <ttl>`).

## Observabilidade

Cada evento gera uma linha de log com `reserva`, `eventId`, `forward` e
o motivo da decisão. Redirecione o stdout do container para o que a
empresa já usa (CloudWatch, Loki, etc.) para ter visibilidade equivalente
à que vocês tinham nos logs do Make, sem o custo de operação.