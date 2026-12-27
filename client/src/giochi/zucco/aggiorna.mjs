// Copia il gioco La fuga di Zucco dal repo della festa nel sito, e ne controlla la copia.
// Origine: repo halloween-2027 (Xp67), cartella 14_Giochi_e_Community/giochi/zucco/ (ramo main).
//
//   node src/giochi/zucco/aggiorna.mjs <cartella del gioco> [--pixelfx <cartella di pixelfx>]
//   node src/giochi/zucco/aggiorna.mjs --controlla [<cartella del gioco>]
//
// (dalla cartella client/). <cartella del gioco> è quella con index.html e src/sim.js, per esempio
// .../halloween-2027/14_Giochi_e_Community/giochi/zucco, con il ramo main aggiornato.
//
// Cosa copia, in client/public/giochi/zucco/<impronta>/ (Vite lo mette in dist, in produzione lo serve WhiteNoise):
//   index.html  riscritta per il sito: carica /static/giochi/giochi-sdk.js e usa solo opzioniSito(), senza la classifica di prova
//   stile.css, src/*.js, assets/  come nel gioco
//   pixelfx/    solo i moduli che il gioco importa, dal commit fissato nel Dockerfile del gioco (scaricato da GitHub)
// Non copia server/, test/, tools/, Dockerfile, README e il resto del progetto.
//
// <impronta> è lo SHA-256 (12 cifre) di tutti i file copiati: ogni versione ha un percorso nuovo, così
// browser e Cloudflare non mischiano moduli vecchi e nuovi. Le versioni precedenti si cancellano.
// ORIGINE.json (accanto a questo script) dice commit, versione delle regole, impronta e percorso: il catalogo
// (catalogo.ts) lo legge per sapere quale pagina aprire.
//
// Regole del server: le partite le rigioca il backend con la sua copia di sim.js
// (backend/giochi/verificatori/zucco/, vedi AGGIORNA.md lì). Questo script controlla che sim.js e i moduli
// che importa siano identici a quella copia: se no avvisa, e --controlla fallisce. Le due copie si aggiornano
// e si pubblicano insieme:
//   cd backend && node giochi/verificatori/zucco/aggiorna.mjs <cartella del gioco>
//   cd client  && node src/giochi/zucco/aggiorna.mjs <cartella del gioco>

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const QUI = dirname(fileURLToPath(import.meta.url));
const CLIENT = resolve(QUI, "../../..");
const PUBBLICO = join(CLIENT, "public/giochi/zucco");
const FILE_ORIGINE = join(QUI, "ORIGINE.json");
const ORIGINE_BACKEND = resolve(CLIENT, "../backend/giochi/verificatori/zucco/ORIGINE.json");
const PERCORSO_ORIGINE = "14_Giochi_e_Community/giochi/zucco/";
const SDK = "/static/giochi/giochi-sdk.js";

const aCapoLF = (testo) => Buffer.from(testo.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
const impronta = (testo) => createHash("sha256").update(aCapoLF(testo)).digest("hex");

function elenca(cartella, base = cartella) {
  const fuori = [];
  for (const nome of readdirSync(cartella)) {
    const file = join(cartella, nome);
    if (statSync(file).isDirectory()) fuori.push(...elenca(file, base));
    else fuori.push(relative(base, file).split("\\").join("/"));
  }
  return fuori.sort();
}

/** La pagina del gioco per il sito: SDK del sito, pixelfx accanto, niente classifica di prova. */
function paginaSito(html) {
  const sostituisci = (da, a, cosa) => {
    if (!da.test(html)) throw new Error(`index.html del gioco è cambiata: non trovo ${cosa}. Aggiorna paginaSito() in aggiorna.mjs`);
    html = html.replace(da, a);
  };
  sostituisci(/\.\/node_modules\/pixelfx\//g, "./pixelfx/", "gli import di pixelfx");
  sostituisci(
    /<script type="module">[\s\S]*?<\/script>/,
    [
      `<script src="${SDK}"></script>`,
      `    <script type="module">`,
      `      // Copia per il sito (client/src/giochi/zucco/aggiorna.mjs): partite, seme e classifica dalle API del sito.`,
      `      // Senza GiochiSDK (per esempio in sviluppo con Vite) si gioca lo stesso, fuori classifica.`,
      `      import { avviaGioco } from "./src/gioco.js";`,
      `      import { opzioniSito } from "./src/sito.js";`,
      `      avviaGioco(document.getElementById("gioco"), opzioniSito() ?? {});`,
      `    </script>`,
    ].join("\n"),
    "lo script che avvia il gioco",
  );
  return aCapoLF(html);
}

/** I moduli di pixelfx che servono: quelli della mappa degli import e quelli che importano, e basta. */
function moduliPixelfx(radice, html) {
  const inizio = [...html.toString("utf8").matchAll(/"\.\/pixelfx\/(src\/[^"]+\.js)"/g)].map((m) => m[1]);
  if (!inizio.length) throw new Error("index.html non importa niente da pixelfx");
  const trovati = new Map();
  const daLeggere = [...inizio];
  while (daLeggere.length) {
    const nome = daLeggere.pop();
    if (trovati.has(nome)) continue;
    const file = join(radice, nome);
    if (!existsSync(file)) throw new Error(`Manca ${file}`);
    const testo = aCapoLF(readFileSync(file));
    trovati.set(nome, testo);
    for (const [, origine] of testo.toString("utf8").matchAll(/(?:import|export)\s(?:[^;]*?from\s*)?["']([^"']+)["']/g)) {
      if (!origine.startsWith(".")) throw new Error(`${nome} importa "${origine}": serve una voce nella mappa degli import`);
      daLeggere.push(posix.join(posix.dirname(nome), origine));
    }
  }
  for (const extra of ["LICENSE", "NOTICE.md"]) {
    if (existsSync(join(radice, extra))) trovati.set(extra, aCapoLF(readFileSync(join(radice, extra))));
  }
  return trovati;
}

function commitPixelfx(cartellaGioco) {
  const docker = readFileSync(join(cartellaGioco, "Dockerfile"), "utf8");
  const commit = docker.match(/pixelfx\/archive\/([0-9a-f]{40})\.tar\.gz/)?.[1];
  if (!commit) throw new Error("Non trovo il commit di pixelfx nel Dockerfile del gioco");
  return commit;
}

async function scaricaPixelfx(commit) {
  const cartella = mkdtempSync(join(tmpdir(), "pixelfx-"));
  const risposta = await fetch(`https://github.com/patch-gg/pixelfx/archive/${commit}.tar.gz`);
  if (!risposta.ok) throw new Error(`Download di pixelfx ${commit}: HTTP ${risposta.status}`);
  writeFileSync(join(cartella, "pixelfx.tar.gz"), Buffer.from(await risposta.arrayBuffer()));
  // Percorsi relativi e cwd: il tar di Git per Windows legge "C:" come un host remoto.
  execFileSync("tar", ["-xzf", "pixelfx.tar.gz", "--strip-components=1"], { cwd: cartella, stdio: "inherit" });
  return cartella;
}

function commitDi(cartellaGioco) {
  try {
    const opzioni = { cwd: cartellaGioco, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    const commit = execFileSync("git", ["log", "-1", "--format=%H", "--", "."], opzioni).trim();
    const modificato = execFileSync("git", ["status", "--porcelain", "--", "."], opzioni).trim() !== "";
    return commit ? `${commit}${modificato ? " (con modifiche non salvate)" : ""}` : null;
  } catch {
    return null;
  }
}

/** Tutti i file della copia, percorso → contenuto (a capo LF). */
async function preparaCopia(cartellaGioco, cartellaPixelfx) {
  const file = new Map();
  const html = paginaSito(readFileSync(join(cartellaGioco, "index.html"), "utf8"));
  file.set("index.html", html);
  file.set("stile.css", aCapoLF(readFileSync(join(cartellaGioco, "stile.css"))));
  for (const nome of elenca(join(cartellaGioco, "src"))) file.set(`src/${nome}`, aCapoLF(readFileSync(join(cartellaGioco, "src", nome))));
  for (const nome of elenca(join(cartellaGioco, "assets"))) file.set(`assets/${nome}`, aCapoLF(readFileSync(join(cartellaGioco, "assets", nome))));
  const pixelfx = commitPixelfx(cartellaGioco);
  const radice = cartellaPixelfx ?? (await scaricaPixelfx(pixelfx));
  for (const [nome, testo] of moduliPixelfx(radice, html)) file.set(`pixelfx/${nome}`, testo);
  return { file, pixelfx };
}

const improntaDi = (file) => {
  const h = createHash("sha256");
  for (const nome of [...file.keys()].sort()) h.update(`${nome}\n`).update(file.get(nome));
  return h.digest("hex").slice(0, 12);
};

const versioneDi = (testoSim) => Number(testoSim.toString("utf8").match(/export const VERSIONE = (\d+);/)?.[1]);

/** sim.js e i moduli che importa devono essere quelli che il backend usa per rigiocare. */
function problemiRegole(leggi) {
  if (!existsSync(ORIGINE_BACKEND)) return [`Manca ${ORIGINE_BACKEND}`];
  const backend = JSON.parse(readFileSync(ORIGINE_BACKEND, "utf8"));
  const problemi = [];
  for (const [nome, hash] of Object.entries(backend.file)) {
    const testo = leggi(`src/${nome}`);
    if (!testo) problemi.push(`Nel gioco manca src/${nome}, che il backend usa per rigiocare`);
    else if (impronta(testo) !== hash) problemi.push(`src/${nome} è diverso dalla copia delle regole del backend: aggiorna anche quella (AGGIORNA.md)`);
  }
  const versione = versioneDi(leggi("src/sim.js") ?? "");
  if (versione !== backend.versione) problemi.push(`Il gioco ha VERSIONE ${versione}, le regole del backend ${backend.versione}`);
  return problemi;
}

async function copia(cartellaGioco, cartellaPixelfx) {
  const { file, pixelfx } = await preparaCopia(cartellaGioco, cartellaPixelfx);
  const v = improntaDi(file);
  rmSync(PUBBLICO, { recursive: true, force: true });
  for (const [nome, testo] of file) {
    const dest = join(PUBBLICO, v, nome);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, testo);
  }
  const elenco = Object.fromEntries([...file.keys()].sort().map((nome) => [nome, impronta(file.get(nome))]));
  const origine = {
    origine: `halloween-2027 (Xp67): ${PERCORSO_ORIGINE}`,
    commit: commitDi(cartellaGioco),
    pixelfx: `patch-gg/pixelfx@${pixelfx}`,
    versione: versioneDi(file.get("src/sim.js")),
    impronta: v,
    percorso: `/giochi/zucco/${v}/index.html`,
    file: elenco,
  };
  writeFileSync(FILE_ORIGINE, `${JSON.stringify(origine, null, 2)}\n`);
  console.log(`Copiati ${file.size} file in public/giochi/zucco/${v}/: regole versione ${origine.versione}.`);
  const problemi = problemiRegole((nome) => file.get(nome));
  for (const p of problemi) console.log(`ATTENZIONE: ${p}`);
}

async function controlla(cartellaGioco) {
  if (!existsSync(FILE_ORIGINE)) throw new Error("Manca ORIGINE.json: lancia prima la copia.");
  const origine = JSON.parse(readFileSync(FILE_ORIGINE, "utf8"));
  const problemi = [];
  const versioni = existsSync(PUBBLICO) ? readdirSync(PUBBLICO) : [];
  if (versioni.join() !== origine.impronta) problemi.push(`In public/giochi/zucco/ ci sono ${versioni.join(", ") || "nessuna versione"}, ORIGINE.json dice ${origine.impronta}`);
  const cartella = join(PUBBLICO, origine.impronta);
  const presenti = existsSync(cartella) ? elenca(cartella) : [];
  const attesi = Object.keys(origine.file).sort();
  if (presenti.join() !== attesi.join()) problemi.push("I file copiati non sono quelli elencati in ORIGINE.json");
  const letti = new Map(presenti.map((nome) => [nome, aCapoLF(readFileSync(join(cartella, nome)))]));
  for (const nome of attesi) {
    if (letti.has(nome) && impronta(letti.get(nome)) !== origine.file[nome]) problemi.push(`${nome} è stato modificato dopo la copia`);
  }
  if (letti.size && improntaDi(letti) !== origine.impronta) problemi.push("L'impronta dei file non è quella del percorso");
  problemi.push(...problemiRegole((nome) => letti.get(nome)));
  if (cartellaGioco) {
    const { file } = await preparaCopia(cartellaGioco);
    if (improntaDi(file) !== origine.impronta) problemi.push("Il gioco è cambiato dopo la copia: rifai la copia");
  }
  if (problemi.length) {
    for (const p of problemi) console.error(`- ${p}`);
    process.exitCode = 1;
  } else {
    console.log(`Copia di Zucco in ordine: ${origine.impronta}, regole versione ${origine.versione} uguali al backend${cartellaGioco ? ", uguale al gioco" : ""}.`);
  }
}

const argomenti = process.argv.slice(2);
const soloControllo = argomenti[0] === "--controlla";
const iPixelfx = argomenti.indexOf("--pixelfx");
const cartellaPixelfx = iPixelfx >= 0 ? resolve(argomenti[iPixelfx + 1]) : undefined;
const cartella = (soloControllo ? argomenti[1] : argomenti[0]) ?? undefined;
if (!soloControllo && (!cartella || cartella === "--pixelfx")) {
  console.error("Uso: node src/giochi/zucco/aggiorna.mjs <cartella del gioco> [--pixelfx <cartella>]  oppure  --controlla [<cartella del gioco>]");
  process.exit(2);
}
try {
  await (soloControllo ? controlla(cartella && resolve(cartella)) : copia(resolve(cartella), cartellaPixelfx));
} catch (errore) {
  console.error(errore.message);
  process.exitCode = 1;
}
