import { CONFIG, VENUES } from "../config.js";
import type { VenueAdapter } from "../types.js";
import { hyperliquid } from "./hyperliquid.js";
import { lighter } from "./lighter.js";
import { createMockVenue } from "./mock.js";
import { backpack, extended, paradex } from "./extra.js";
import { pacifica } from "./pacifica.js";

const LIVE: Record<string, VenueAdapter> = { hyperliquid, pacifica, lighter, extended, paradex, backpack };

export function loadVenues(): VenueAdapter[] {
  const ids = Object.values(VENUES).filter((v) => v.enabled).map((v) => v.id);
  if (CONFIG.mock) return ids.map((id, i) => createMockVenue(id, 1000 + i * 77, (i - 1) * 3));
  return ids.map((id) => LIVE[id]).filter(Boolean);
}
