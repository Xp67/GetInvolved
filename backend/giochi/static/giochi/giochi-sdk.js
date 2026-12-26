/*
 * giochi-sdk.js: il client dei giochi di busthorror.com per classifiche e obiettivo di comunità.
 * Nessuna dipendenza; script classico (va bene sia con <script src> sia accanto ai moduli ES).
 * Documentazione completa: docs/API_GIOCHI.md.
 *
 *   <script src="/static/giochi/giochi-sdk.js"></script>
 *   <script>
 *     const partita = await GiochiSDK.avviaPartita("zucco");      // { partita, token, seme, scade_il }
 *     // ... il gioco usa partita.seme come seed ...
 *     const esito = await GiochiSDK.inviaRisultato(partita, { punteggio: 1234, durata: 95.2, caramelle: 41, dati: {...} });
 *     const tabella = await GiochiSDK.classifica("zucco", { n: 10 }); // { voci: [...], tua: {...} | null }
 *   </script>
 *
 * Per un'API su un altro indirizzo: GiochiSDK.crea({ base: "https://api.esempio.it/api" }).
 * Gli errori sono GiochiSDK.Errore con `stato` (HTTP), `codice` (es. "token_usato") e `message` in italiano.
 */
(function (globale) {
  "use strict";

  const CHIAVE_ACCESSO = "access"; // le stesse chiavi del sito (shared/src/authTokens)
  const CHIAVE_RINNOVO = "refresh";

  class Errore extends Error {
    constructor(messaggio, stato, codice, dati) {
      super(messaggio);
      this.name = "GiochiErrore";
      this.stato = stato;
      this.codice = codice;
      this.dati = dati;
    }
  }

  function leggiStorage(chiave) {
    try {
      return globale.localStorage ? globale.localStorage.getItem(chiave) : null;
    } catch (e) {
      return null;
    }
  }

  function scriviStorage(chiave, v) {
    try {
      if (globale.localStorage) globale.localStorage.setItem(chiave, v);
    } catch (e) {
      /* senza storage si rifà l'accesso */
    }
  }

  function messaggioDi(dati, stato) {
    if (dati && typeof dati.errore === "string") return dati.errore;
    if (dati && typeof dati.detail === "string") return dati.detail;
    if (dati && typeof dati === "object") {
      for (const k of Object.keys(dati)) {
        const v = Array.isArray(dati[k]) ? dati[k][0] : dati[k];
        if (typeof v === "string") return v;
      }
    }
    if (stato === 401) return "Accedi per giocare in classifica.";
    if (stato === 429) return "Troppe richieste: riprova tra poco.";
    return "Classifica non raggiungibile, riprova tra poco.";
  }

  /**
   * opzioni:
   *   base: prefisso delle API (predefinito "/api")
   *   accesso(): ritorna il JWT di accesso (predefinito localStorage "access")
   *   rinnova(): ritorna un JWT nuovo o null (predefinito: /api/token/refresh/ con localStorage "refresh")
   *   fetch: la funzione fetch da usare (per le prove)
   */
  function crea(opzioni) {
    const o = opzioni || {};
    const base = (o.base || "/api").replace(/\/+$/, "");
    const prendi = o.fetch || (typeof fetch === "function" ? fetch.bind(globale) : null);
    const accesso = o.accesso || (() => leggiStorage(CHIAVE_ACCESSO));
    const rinnova =
      o.rinnova ||
      (async () => {
        const refresh = leggiStorage(CHIAVE_RINNOVO);
        if (!refresh) return null;
        const r = await prendi(base + "/token/refresh/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh: refresh }),
        }).catch(() => null);
        if (!r || !r.ok) return null;
        const d = await r.json().catch(() => null);
        if (!d || !d.access) return null;
        scriviStorage(CHIAVE_ACCESSO, d.access);
        if (d.refresh) scriviStorage(CHIAVE_RINNOVO, d.refresh);
        return d.access;
      });

    async function chiedi(percorso, { metodo = "GET", corpo, query, login = false } = {}) {
      if (!prendi) throw new Errore("fetch non disponibile.", 0, "rete");
      let url = base + percorso;
      if (query) {
        const q = Object.keys(query)
          .filter((k) => query[k] != null)
          .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(query[k]))
          .join("&");
        if (q) url += "?" + q;
      }
      const prova = async (jwt) => {
        const headers = { Accept: "application/json" };
        if (corpo !== undefined) headers["Content-Type"] = "application/json";
        if (jwt) headers.Authorization = "Bearer " + jwt;
        return prendi(url, {
          method: metodo,
          headers: headers,
          body: corpo === undefined ? undefined : JSON.stringify(corpo),
          cache: "no-store",
        });
      };
      let jwt = accesso();
      if (login && !jwt) jwt = await rinnova();
      let r = await prova(jwt).catch(() => null);
      if (r && r.status === 401 && login) {
        const nuovo = await rinnova();
        if (nuovo) r = await prova(nuovo).catch(() => null);
      }
      if (!r) throw new Errore(messaggioDi(null, 0), 0, "rete");
      const dati = await r.json().catch(() => null);
      if (!r.ok) throw new Errore(messaggioDi(dati, r.status), r.status, (dati && dati.codice) || "http_" + r.status, dati);
      return dati;
    }

    return {
      /** Apre una partita sul server. Ritorna { partita, token, seme, scade_il }. Serve l'accesso e un nickname. */
      avviaPartita(slug) {
        return chiedi("/giochi/" + encodeURIComponent(slug) + "/partite/", { metodo: "POST", corpo: {}, login: true });
      },

      /**
       * Invia il risultato. `partita` è l'oggetto di avviaPartita (o direttamente il suo token).
       * risultato: { punteggio, durata?, caramelle?, dati? }; `dati` sono i dati della partita (es. seed e input di Zucco).
       * Ritorna { partita, stato, punteggio, punteggio_classifica, record_personale, caramelle_nel_cesto, verificata }.
       */
      inviaRisultato(partita, risultato) {
        const token = typeof partita === "string" ? partita : partita && partita.token;
        const r = risultato || {};
        return chiedi("/giochi/partite/risultato/", {
          metodo: "POST",
          login: true,
          corpo: { token: token, punteggio: r.punteggio, durata: r.durata, caramelle: r.caramelle || 0, dati: r.dati || {} },
        });
      },

      /** Classifica pubblica: { gioco, periodo, partecipanti, voci: [{ posizione, nickname, punteggio }], tua }. */
      classifica(slug, { n = 10, periodo = "sempre" } = {}) {
        return chiedi("/giochi/" + encodeURIComponent(slug) + "/classifica/", { query: { n: n, periodo: periodo } });
      },

      /** Avanzamento degli obiettivi di comunità; con `gioco` quelli del gioco più i globali. */
      obiettivi({ gioco } = {}) {
        return chiedi("/giochi/obiettivi/", { query: { gioco: gioco } });
      },

      /** Il nickname dell'utente ({ nickname } o { nickname: null }). */
      profilo() {
        return chiedi("/giochi/profilo/", { login: true });
      },

      /** Sceglie o cambia il nickname pubblico. */
      impostaNickname(nickname) {
        return chiedi("/giochi/profilo/", { metodo: "PUT", corpo: { nickname: nickname }, login: true });
      },

      /** Vero se nel browser c'è un accesso (non dice se è ancora valido). */
      haAccesso() {
        return Boolean(accesso() || leggiStorage(CHIAVE_RINNOVO));
      },
    };
  }

  const predefinito = crea();
  const SDK = {
    crea: crea,
    Errore: Errore,
    avviaPartita: (...a) => predefinito.avviaPartita(...a),
    inviaRisultato: (...a) => predefinito.inviaRisultato(...a),
    classifica: (...a) => predefinito.classifica(...a),
    obiettivi: (...a) => predefinito.obiettivi(...a),
    profilo: (...a) => predefinito.profilo(...a),
    impostaNickname: (...a) => predefinito.impostaNickname(...a),
    haAccesso: (...a) => predefinito.haAccesso(...a),
  };

  globale.GiochiSDK = SDK;
  if (typeof module === "object" && module.exports) module.exports = SDK;
})(typeof window !== "undefined" ? window : globalThis);
