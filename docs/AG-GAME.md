# AG GAME: lojëra kazinoje nga jashtë, me kreditet virtuale të 365sim

Burimet: [referenca V5.0.0](https://aggameapi.com/en/api-docs/) dhe [dokumentacioni në GitHub](https://github.com/aggameapi/ag-game-api-docs), lexuar më 28.12.2026.
Integrimi është i fikur derisa të vendosen kredencialet, dhe vetëm super admini e sheh derisa ta hapë vetë.

## Para se ta aktivizosh

Faqja e AG ([platform-capabilities](https://aggameapi.com/en/platform-capabilities/)) i përshkruan lojërat si "Native 1:1 replica", me RTP të ndryshueshme 0–1000% dhe me faqe verifikimi që u ngjajnë atyre zyrtare. Nuk përmend licencë nga studiot.
Kërko me shkrim autorizimin e studiove (PG Soft, Pragmatic Play, JILI etj.) dhe një certifikatë RTP. Pa to, mos e hap për lojtarët.

Portofoli (`server/extcasino/wallet.js`) nuk varet nga AG: për një ofrues tjetër duhet vetëm një adapter i ri pranë `server/extcasino/ag/`.

## Si punon

| Pjesa | Skedari |
| --- | --- |
| Portofoli: bast, fitim, kthim, një transaksion databaze për secilin | `server/extcasino/wallet.js` |
| Konfigurimi, nënshkrimi, klienti, katalogu | `server/extcasino/ag/` |
| Thirrjet që na bën AG | `server/extcasino/ag/callbacks.js` → `/api/ag-wallet/...` |
| API për faqen dhe super adminin | `server/routes/agCasino.js` → `/api/casino/ag/...` |
| Tabelat | `migrations/0036_external_casino.sql` |
| Faqja | `components/casino/ag/` |

- Balanca mbetet te `users.balance` (lek) dhe `users.balance_eur` (euro). Nuk ka balancë të dytë, depozitë, tërheqje apo pagesë.
- Çdo veprim kyç rreshtin e lojtarit, si bastet sportive. `transactionId` është unik: përsëritja kthen përgjigjen e parë dhe nuk lëviz kredite.
- I njëjti `transactionId` me shuma të tjera refuzohet. Një refuzim për kredit të pamjaftueshëm mbetet refuzim.
- Kthimi (cancel) kthen shumën një herë. Nëse vjen para bastit, basti i vonuar refuzohet. Një bast i paguar nuk kthehet vetë.
- Çdo bast shkruhet edhe te `casino_rounds`, ndaj raportet ekzistuese të kazinosë e përfshijnë.
- AG merr një ID të rastësishme për lojtarin, jo emrin e përdoruesit.

## Endpoint-et

| Rruga e AG | Gjendja |
| --- | --- |
| `/game/v5/game/url` | gati, sipas fushave të publikuara |
| `/game/v5/game/record` | gati, përdoret për krahasimin e raundeve |
| `/game/v5/providers`, `/categories`, `/games` | gati; emrat e fushave të përgjigjes nuk janë publikë, vendosen te `AG_CONTRACT` |
| `{MERCHANT-URL}/wallet/win` | gati, sipas fushave të publikuara |
| `{MERCHANT-URL}/wallet/balance`, `/player/info`, `/wallet/bet`, `/wallet/cancel` | të përgatitura, por të mbyllura: fushat nuk janë publike. Kodi pret të njëjtat emra si `/wallet/win`; hapen te `AG_CONTRACT.callbacks` pasi t'i konfirmojë AG |
| `/game/v5/player/force/logout` | jo: fushat nuk janë publike |
| `/game/v5/cash/*`, rikthimi i fondeve, konfigurimi i merchant-it | jo: i përkasin modelit "transfer wallet" ose rruga nuk publikohet |

`MERCHANT-URL` që i jepet AG: `https://365sim.uk/api/ag-wallet`

## Variablat (`/opt/365sim/.env.local`)

| Variabla | Nga vjen |
| --- | --- |
| `AG_ENABLED` | `1` = ndezur |
| `AG_ENV` | `test` ose `production` (etiketë; përdor kredenciale të ndara) |
| `AG_BASE_URL`, `AG_MERCHANT_CODE`, `AG_SECRET_KEY`, `AG_CONTENT_PROCESSING_TYPE` | AG |
| `AG_GAME_HOSTS` | AG: adresat nga hapen lojërat, me presje. `.example.com` = çdo nëndomen |
| `AG_RETURN_URL` | `https://365sim.uk/ag-return.html` |
| `AG_CALLBACK_IPS` | AG, opsionale: pranon thirrje vetëm nga këto adresa |
| `AG_LANGUAGE` | `en` |
| `AG_CONTRACT` | JSON në një rresht, brenda thonjëzave teke (më poshtë) |
| `AG_TIMEOUT_MS`, `AG_MAX_SKEW_MS` | opsionale: 10000 dhe 300000; për Docker shtohen edhe te `docker-compose.local.yml` |

`AG_CONTRACT` mban atë që AG nuk e publikon. Ky është SHEMBULL i formës; emrat pas `list`, `code`, `name`... duhen marrë nga përgjigjja e vërtetë:

```json
{"timestampFormat":"ms","callbacks":["balance","bet","win","cancel"],"freeStake":"ignore","currencies":{"ALL":"AL_ALL","EUR":"DE_EUR"},"providers":{"list":"data","code":"code","name":"name","logo":"logo"},"categories":{"list":"data","code":"code","name":"name"},"games":{"list":"data.list","code":"gameCode","name":"name","provider":"provider","category":"category","image":"image"}}
```

- `timestampFormat`: `ms`, `s` ose `iso`.
- `freeStake`: `debit` ose `ignore`, për raunde falas ku `betAmount` nuk është zero.
- `playerResponse`: vetëm nëse AG përdor `/player/info`, p.sh. `{"playerId":"playerId"}`.
- `requests`: fusha shtesë për thirrjet e katalogut, p.sh. `{"games":{"currencyCode":"AL_ALL"}}`.
- `gamesPageSize`: 100 si parazgjedhje.

## Pyetjet për AG

1. Autorizimi me shkrim i secilës studio dhe certifikata e RTP-së.
2. A pranojnë platformë me kredite virtuale, dhe si faturohet (GGR-ja fillon nga 2% sipas faqes së tyre)?
3. Adresa e testimit, merchant code, çelësi, `X-CONTENT-PROCESSING-TYPE`, formati i `X-TIMESTAMP`.
4. Fushat e plota të `/wallet/balance`, `/player/info`, `/wallet/bet`, `/wallet/cancel`, dhe cilat përdoren.
5. Fushat e përgjigjeve të `providers`, `categories`, `games`.
6. A dërgohet `/wallet/win` edhe për raundet e humbura? A përsëritet një thirrje e dështuar, dhe sa herë?
7. Me `isFree=true`, a zbritet `betAmount`?
8. Kodi i monedhës: `AL_ALL` dhe `DE_EUR`, apo vetëm `ALL` dhe `EUR`? Sa shifra pas presjes? (365sim pranon 2.)
9. Adresat IP të thirrjeve dhe adresat (host) të lojërave.

## Aktivizimi

1. Bashko degën `feat/ag-game-casino` në `main`, pastaj në VPS: `cd /opt/365sim && sh local/deploy.sh verify`.
2. Vendos variablat në `.env.local`, me `AG_CONTRACT='{"timestampFormat":"ms"}'` në fillim, dhe `AG_ENABLED=1`.
3. Rindez: `docker compose --env-file .env.local -f docker-compose.local.yml up -d app`
4. Paneli i super adminit → Casino → AG GAME → "Shiko përgjigjen e vërtetë të AG". Plotëso `AG_CONTRACT` me emrat e saktë dhe rindez.
5. "Merr katalogun nga AG". Provo disa lojëra me "Vetëm unë", pastaj "Krahaso 24 orët e fundit me AG".
6. Vetëm kur gjithçka përputhet dhe ke autorizimet: "Të gjithë".

Për ta fikur menjëherë: "Askush" në panel. Bastet e reja ndalen; fitimet dhe kthimet e raundeve të hapura vazhdojnë. `AG_ENABLED=0` i mbyll të gjitha thirrjet, ndaj përdore vetëm kur nuk ka raunde të hapura.

## Testet

```sh
npx vitest run tests/agGame.test.js
TEST_DATABASE_URL='postgresql://postgres@localhost:5432/sim_test?sslmode=disable' npx vitest run tests/agWallet.db.test.js
```

Testi i dytë kërkon një databazë bosh prove, kurrë atë të vërtetën. Të dyja provojnë kodin tonë, jo serverët e AG.
