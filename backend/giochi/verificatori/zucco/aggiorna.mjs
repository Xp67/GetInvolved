// Ricopia le regole di La fuga di Zucco dal repo del gioco e ne controlla la versione.
// Origine: repo halloween-2027 (Xp67), cartella 14_Giochi_e_Community/giochi/zucco/src/
//
//   node giochi/verificatori/zucco/aggiorna.mjs <cartella del gioco>              copia sim.js e i moduli che importa
//   node giochi/verificatori/zucco/aggiorna.mjs --controlla [<cartella del gioco>] controlla le copie (e che siano uguali all'origine)
//
// <cartella del gioco> è quella con src/sim.js, per esempio .../halloween-2027/14_Giochi_e_Community/giochi/zucco.
// Le copie in regole/ sono identiche (a capo LF, come nei due repo): versione, origine e impronte stanno in ORIGINE.json.
// Istruzioni complete: AGGIORNA.md.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const QUI = dirname(fileURLToPath(import.meta.url));
const REGOLE = join(QUI, "regole");
const FILE_ORIGINE = join(QUI, "ORIGINE.json");
const PERCORSO_ORIGINE = "14_Giochi_e_Community/giochi/zucco/src/";
// La versione che il backend si aspetta: Gioco.versione_regole di "zucco" (crea_giochi.py, poi l'admin).
const CREA_GIOCHI = resolve(QUI, "../../management/commands/crea_giochi.py");

// A capo sempre LF, come nel repo (git li salva così anche quando la copia di lavoro ha CRLF).
const aCapoLF = (testo) => Buffer.from(testo.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
const impronta = (testo) => createHash("sha256").update(aCapoLF(testo)).digest("hex");

/** sim.js più i moduli che importa, e solo quelli: tutti con percorso relativo, niente pacchetti. */
function moduliDi(src) {
  const trovati = new Map();
  const daLeggere = ["sim.js"];
  while (daLeggere.length) {
    const nome = daLeggere.pop();
    if (trovati.has(nome)) continue;
    const file = join(src, nome);
    if (!existsSync(file)) throw new Error(`Manca ${file}`);
    const testo = aCapoLF(readFileSync(file));
    trovati.set(nome, testo);
    for (const [, origine] of testo.toString("utf8").matchAll(/(?:import|export)\s[^;]*?from\s*["']([^"']+)["']/g)) {
      if (!origine.startsWith("./") || origine.slice(2).includes("/")) {
        throw new Error(`${nome} importa "${origine}": le regole devono importare solo file accanto a sim.js`);
      }
      daLeggere.push(origine.slice(2));
    }
  }
  return trovati;
}

async function versioneDi(cartella) {
  // Un parametro diverso a ogni lettura: senza, Node rileggerebbe il modulo già caricato.
  const { VERSIONE } = await import(`${pathToFileURL(join(cartella, "sim.js")).href}?t=${Date.now()}`);
  return VERSIONE;
}

function versioneBackend() {
  const testo = readFileSync(CREA_GIOCHI, "utf8");
  return testo.match(/"versione_regole":\s*"([^"]*)"/)?.[1] ?? null;
}

function commitDi(cartellaGioco) {
  try {
    const opzioni = { cwd: cartellaGioco, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    const commit = execFileSync("git", ["log", "-1", "--format=%H", "--", "src"], opzioni).trim();
    const modificato = execFileSync("git", ["status", "--porcelain", "--", "src"], opzioni).trim() !== "";
    return commit ? `${commit}${modificato ? " (con modifiche non salvate)" : ""}` : null;
  } catch {
    return null;
  }
}

async function copia(cartellaGioco) {
  const src = join(cartellaGioco, "src");
  const moduli = moduliDi(src);
  rmSync(REGOLE, { recursive: true, force: true });
  mkdirSync(REGOLE, { recursive: true });
  const file = {};
  for (const nome of [...moduli.keys()].sort()) {
    writeFileSync(join(REGOLE, nome), moduli.get(nome));
    file[nome] = impronta(moduli.get(nome));
  }
  const versione = await versioneDi(REGOLE);
  const origine = { origine: `halloween-2027 (Xp67): ${PERCORSO_ORIGINE}`, commit: commitDi(cartellaGioco), versione, file };
  writeFileSync(FILE_ORIGINE, `${JSON.stringify(origine, null, 2)}\n`);
  console.log(`Copiati ${Object.keys(file).join(", ")}: regole versione ${versione}.`);
  const attesa = versioneBackend();
  if (String(versione) !== attesa) {
    console.log(
      `ATTENZIONE: crea_giochi.py dice versione_regole "${attesa}". Aggiornala lì e nell'admin (Gioco "zucco"), ` +
        "altrimenti le partite nuove vengono rifiutate o non verificate.",
    );
  }
}

async function controlla(cartellaGioco) {
  const problemi = [];
  if (!existsSync(FILE_ORIGINE)) throw new Error("Manca ORIGINE.json: lancia prima la copia.");
  const origine = JSON.parse(readFileSync(FILE_ORIGINE, "utf8"));
  const presenti = existsSync(REGOLE) ? readdirSync(REGOLE).sort() : [];
  const attesi = Object.keys(origine.file).sort();
  if (presenti.join() !== attesi.join()) problemi.push(`In regole/ ci sono ${presenti.join(", ")}, ORIGINE.json elenca ${attesi.join(", ")}`);
  for (const nome of attesi) {
    const file = join(REGOLE, nome);
    if (existsSync(file) && impronta(readFileSync(file)) !== origine.file[nome]) problemi.push(`${nome} è stato modificato dopo la copia`);
  }
  const versione = await versioneDi(REGOLE);
  if (versione !== origine.versione) problemi.push(`sim.js ha VERSIONE ${versione}, ORIGINE.json dice ${origine.versione}`);
  if (String(versione) !== versioneBackend()) problemi.push(`sim.js ha VERSIONE ${versione}, crea_giochi.py dice "${versioneBackend()}"`);

  if (cartellaGioco) {
    const moduli = moduliDi(join(cartellaGioco, "src"));
    const nomi = [...moduli.keys()].sort();
    if (nomi.join() !== attesi.join()) problemi.push(`Nel gioco sim.js oggi usa ${nomi.join(", ")}: rifai la copia`);
    for (const nome of nomi) {
      if (origine.file[nome] && impronta(moduli.get(nome)) !== origine.file[nome]) problemi.push(`${nome} nel gioco è cambiato: rifai la copia`);
    }
  }

  if (problemi.length) {
    for (const p of problemi) console.error(`- ${p}`);
    process.exitCode = 1;
  } else {
    console.log(`Regole di Zucco in ordine: versione ${versione}${cartellaGioco ? ", uguali al gioco" : ""}.`);
  }
}

const argomenti = process.argv.slice(2);
const soloControllo = argomenti[0] === "--controlla";
const cartella = soloControllo ? argomenti[1] : argomenti[0];
if (!soloControllo && !cartella) {
  console.error("Uso: node aggiorna.mjs <cartella del gioco>  oppure  node aggiorna.mjs --controlla [<cartella del gioco>]");
  process.exit(2);
}
try {
  await (soloControllo ? controlla(cartella && resolve(cartella)) : copia(resolve(cartella)));
} catch (errore) {
  console.error(errore.message);
  process.exitCode = 1;
}
