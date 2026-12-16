# Terminali live — dy providerë

Faqja: `/terminal` (tabela) dhe `/terminal/ndeshje/<id>` (një ndeshje me të gjitha tregjet). Nuk kërkon
hyrje dhe nuk ngarkon shell-in e sportsbook-ut.

## Rendi i burimeve

| Rendi | Burimi | Çfarë jep | Kur humbet |
|-------|--------|-----------|------------|
| 1 | Provideri aktual i app-it — `GET /api/matches` | ndeshjet, rezultati, minuta, statusi, koeficientët 1X2 / totali / BTTS / kënde / kartonë | nëse kërkesa dështon ose lista është bosh, bordi kalon te provideri 2 |
| 2 | Modeli vendas (`utils/live/engine.ts`) | vetëm fushat që provideri 1 nuk i dërgoi: treg i munguar ose i pezulluar, kënde/kartonë pa numër, goditje, zotërim, xG, goli tjetër | kurrë nuk e zëvendëson një vlerë që provideri 1 e dërgoi |

Fusha sipas fushës, jo ndeshje sipas ndeshje: një ndeshje mund të ketë 1X2 nga provideri 1 dhe vetëm
linjën e këndeve nga provideri 2.

## Si ruhet gjurmimi

`Match.sources.filled` mban listën e treguesve që u plotësuan (p.sh. `['kënde', 'Mbi 2.5']`), kështu
që ndërfaqja mund të tregojë “i plotësuar” pa e paraqitur çmimin e modelit si kuotë e libralidhësit.

## Konfigurimi

- `PRIMARY_POLL_MS` (6s, `utils/live/provider.ts`): sa shpesh lexohet provideri 1. Bordi rifreskohet
  çdo 1.5s, por çmimet e para vijnë vetëm me një lexim të ri.
- Një provider i tretë (feed koeficientësh i jashtëm) shtohet si hap i ndërmjetëm në `compose()`:
  lexohet pas providerit 1 dhe para modelit, me të njëjtin rregull “vetëm kur mungon”.
- Provideri 1 lexohet me tokenin e `localStorage` (`betsim_token`) kur ekziston, që të mos humbasë
  autorizimi kur ndeshjet kërkojnë sesion.

## Kufizime

- `GET /api/matches` kthen vetëm tregun 1X2 për listën; tregjet e tjera vijnë nga modeli derisa të
  lexohet `GET /api/matches/:id` për ndeshjen e hapur.
- Provideri 1 nuk dërgon timeline në listë: goli/kartoni/këndi regjistrohet kur vërehet rritja e
  numëruesit mes dy leximeve, në minutën aktuale. Nuk shpiket histori para se app-i ta shihte ndeshjen.
