// Prova del client senza browser: node giochi/tests/js/sdk.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const memoria = new Map([["access", "vecchio"], ["refresh", "r1"]]);
globalThis.localStorage = { getItem: (k) => memoria.get(k) ?? null, setItem: (k, v) => memoria.set(k, v) };
const SDK = require("../../static/giochi/giochi-sdk.js");

const chiamate = [];
function finto(url, init) {
  chiamate.push({ url, init });
  const rispondi = (stato, dati) => Promise.resolve({ ok: stato < 400, status: stato, json: () => Promise.resolve(dati) });
  if (url.endsWith("/token/refresh/")) return rispondi(200, { access: "nuovo" });
  if (url.includes("/partite/risultato/")) {
    const corpo = JSON.parse(init.body);
    if (corpo.token === "usato") return rispondi(409, { codice: "token_usato", errore: "Questa partita è già stata inviata." });
    return rispondi(200, { stato: "valida", punteggio: corpo.punteggio });
  }
  if (url.includes("/partite/")) {
    if (init.headers.Authorization !== "Bearer nuovo") return rispondi(401, { detail: "Token scaduto" });
    return rispondi(201, { partita: 1, token: "t1", seme: 42 });
  }
  if (url.includes("/classifica/")) return rispondi(200, { voci: [], tua: null, url });
  return rispondi(404, {});
}

const sdk = SDK.crea({ base: "/api", fetch: finto });
const p = await sdk.avviaPartita("zucco");
assert.equal(p.seme, 42);
assert.equal(memoria.get("access"), "nuovo", "il token di accesso scaduto viene rinnovato");
const esito = await sdk.inviaRisultato(p, { punteggio: 7, durata: 12 });
assert.equal(esito.punteggio, 7);
assert.deepEqual(Object.keys(JSON.parse(chiamate.at(-1).init.body)).sort(), ["caramelle", "dati", "durata", "punteggio", "token"]);
await assert.rejects(sdk.inviaRisultato("usato", { punteggio: 1 }), (e) => e instanceof SDK.Errore && e.codice === "token_usato" && e.stato === 409);
const c = await sdk.classifica("zucco", { n: 5, periodo: "settimana" });
assert.match(c.url, /\/api\/giochi\/zucco\/classifica\/\?n=5&periodo=settimana$/);
assert.equal(chiamate.at(-1).init.headers.Authorization, "Bearer nuovo");
console.log("giochi-sdk: tutte le prove passate");
