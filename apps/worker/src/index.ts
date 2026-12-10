import { generateGrid, loadAccounts, saveAccounts } from "./accounts/accounts.js";
import { CONFIG, VENUES } from "./config.js";
import { Desk } from "./engine.js";
import { startFsvzoFeed } from "./fsvo/codeSignals.js";
import { startMockSignals } from "./fsvo/mockSignals.js";
import { startServer } from "./server.js";
import { loadVenues } from "./venues/index.js";

if (CONFIG.liveTrading && !CONFIG.dryRun) console.warn("[desk] ⚠ LIVE TRADING ENABLED");
console.log(`[desk] mode: ${CONFIG.mock ? "MOCK data" : "LIVE data"}, execution: ${CONFIG.liveTrading && !CONFIG.dryRun ? "LIVE" : "PAPER"}`);

if (!loadAccounts().length) {
  saveAccounts(generateGrid(10, Object.keys(VENUES)));
  console.log("[desk] no accounts.json found — generated a 10-wallet grid (edit data/accounts.json)");
}

const desk = new Desk(loadVenues());
startServer(desk);
if (CONFIG.mock) startMockSignals(desk.signals, () => CONFIG.fsvo.symbols);
else startFsvzoFeed(desk.signals, (m) => desk.log(m)); // skips itself while the source is "webhook"

let running = false;
const loop = async () => {
  if (running) return;
  running = true;
  try { await desk.tick(); } catch (e) { console.error("[desk] tick failed:", e); }
  finally { running = false; }
};
void loop();
setInterval(loop, CONFIG.loopMs);
