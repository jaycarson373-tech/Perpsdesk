import { CONFIG, VENUES } from "../config.js";
import type { VenueAdapter } from "../types.js";
import { entropy, hyperliquid, tradexyz } from "./hyperliquid.js";
import { qfex } from "./qfex.js";
import { lighter, lighterrh } from "./lighter.js";
import { createMockVenue } from "./mock.js";
import { backpack, extended, paradex } from "./extra.js";
import { pacifica } from "./pacifica.js";
import { real } from "./real.js";
import { imperial } from "./imperial.js";
import { risex } from "./risex.js";
import { txflow } from "./txflow.js";
import { phoenix } from "./phoenix.js";
import { arcus } from "./arcus.js";
import { aster } from "./aster.js";
import { edgex } from "./edgex.js";
import { grvt } from "./grvt.js";
import { ondo } from "./ondo.js";
import { nado } from "./nado.js";
import { popdex } from "./popdex.js";

const LIVE: Record<string, VenueAdapter> = { hyperliquid, tradexyz, pacifica, lighter, extended, paradex, backpack, real, imperial, risex, txflow, phoenix, arcus, aster, edgex, grvt, lighterrh, ondo, nado, popdex, qfex, entropy };

/** Venues with a working adapter. Mock mode simulates exactly these, so mock and live show the same venue set. */
export const ADAPTER_IDS = Object.keys(LIVE);

/**
 * Every adapter we have, enabled or not. The desk checks VENUES[id].enabled each tick,
 * so switching a venue on or off in Settings needs no restart.
 */
export function loadVenues(): VenueAdapter[] {
  const ids = ADAPTER_IDS.filter((id) => VENUES[id]);
  if (CONFIG.mock) return ids.map((id, i) => createMockVenue(id, 1000 + i * 77, (i - 1) * 3));
  return ids.map((id) => LIVE[id]);
}
