// Copied from apps/worker (src/engine.ts snapshot(), strategies/*, points/points.ts, backtest/engine.ts).
// The web app must build on its own, so keep these in sync by hand when the worker's API changes.

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "45m", "1h", "2h", "3h", "4h"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export type StrategyFamily = "funding_arb" | "spread_arb" | "market_making" | "fsvo" | "hedged_volume";
export const STRATEGIES: StrategyFamily[] = ["funding_arb", "spread_arb", "market_making", "fsvo", "hedged_volume"];

export interface FundingArbOpportunity {
  symbol: string;
  shortVenue: string;
  longVenue: string;
  shortFundingHourly: number;
  longFundingHourly: number;
  shortIntervalHours: number;
  longIntervalHours: number;
  nextFundingTs?: number;
  spreadHourly: number;
  realized24hHourly?: number;
  realized7dHourly?: number;
  rankHourly: number;
  grossApr: number;
  feeCostFrac: number;
  execCostFrac: number;
  netApr: number;
  /** Infinity in the worker serializes to null in JSON. */
  breakevenHours: number | null;
  basisBps: number;
  minOiUsd: number;
  fillable: boolean;
  pointsEligible: boolean;
  mode: "profit" | "points" | null;
  flags: string[];
}

export interface SpreadArbOpportunity {
  symbol: string;
  buyVenue: string;
  sellVenue: string;
  buyPx: number;
  sellPx: number;
  grossBps: number;
  feeBps: number;
  netBps: number;
  maxSizeBase: number;
  pointsEligible: boolean;
  mode: "profit" | "points" | null;
}

/** apps/worker/src/strategies/hedgedVolume.ts HedgedVolumeOpp (the fields the dashboard shows). */
export interface HedgedVolumeOpp {
  symbol: string; longVenue: string; shortVenue: string; style: "taker" | "maker-taker"; makerLeg?: "long" | "short";
  feeBps: number; spreadBps: number; fundingBps: number; netCostBps: number; costPer1m: number; basisBps: number;
  minDepthUsd: number; minVolume24hUsd: number; rwa: boolean; ok: boolean;
  /** Short venue's premium over the long venue above its normal, bps (basis entries earn it back on convergence). */
  excessBps?: number;
}
export interface HedgedPair { symbol: string; longAcct: string; shortAcct: string; longVenue: string; shortVenue: string; openedAt: number; holdMin: number; style: string; makerLeg?: string; estCostPer1m: number; entry?: "timer" | "basis"; entryExcessBps?: number }
export interface HedgedPending { symbol: string; longAcct: string; shortAcct: string; longVenue: string; shortVenue: string; phase: "open" | "close"; makerLeg?: string; px: number; placedAt: number; estCostPer1m: number }

export interface FundingPair { symbol: string; shortAcct: string; longAcct: string; shortVenue: string; longVenue: string; openedAt: number }
export interface SpreadPair { symbol: string; buyAcct: string; sellAcct: string; buyVenue: string; sellVenue: string; openedAt: number }

export interface AccountVariant {
  timeframe?: string;
  orderStyle: "market" | "limit";
  leverage: number;
  sizeUsd: number;
  note?: string;
}

export interface AccountPosition { symbol: string; sizeBase: number; avgPx: number }

export interface AccountRow {
  id: string;
  wallet: string;
  venue: string;
  strategy: StrategyFamily;
  /** Product suite (worker accounts.ts suiteOf) and a one-line setup label (variantLabel). Older workers omit them. */
  suite?: string;
  setup?: string;
  variant: AccountVariant;
  active: boolean;
  blockedReason?: string;
  /** Mode ladder: what the account is set to in Settings, and where its orders actually go. */
  mode: Mode;
  effectiveMode: "off" | "paper";
  modeReason?: string;
  capitalUsd: number;
  equityUsd: number;
  dayPnlUsd: number;
  pointsWeek: number | null;
  costPerPoint: number | null;
  quoting: string | null;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  fundingUsd: number;
  feesUsd: number;
  volumeUsd: number;
  makerVolumeUsd: number;
  notionalUsd: number;
  positions: AccountPosition[];
}

export type FsvoSignal = "long" | "short" | "flat" | null;
export type FsvoRow = { symbol: string; score: number; coverage: number } & Record<Timeframe, FsvoSignal>;

export interface DeskState {
  ts: number;
  mode: { mock: boolean; liveTrading: boolean; dryRun: boolean; killSwitch: boolean };
  venues: VenueStatus[];
  totals: {
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    fundingUsd: number;
    feesUsd: number;
    volumeUsd: number;
    activeAccounts: number;
    totalAccounts: number;
  };
  fundingOpps: FundingArbOpportunity[];
  spreadOpps: SpreadArbOpportunity[];
  fundingPairs: FundingPair[];
  spreadPairs: SpreadPair[];
  hedgedOpps?: HedgedVolumeOpp[];
  hedgedPairs?: HedgedPair[];
  hedgedPending?: HedgedPending[];
  fsvo: FsvoRow[];
  accounts: AccountRow[];
  events: { ts: number; msg: string }[];
  errors: Record<string, string>;
}

export const MODES = ["off", "paper", "testnet", "live"] as const;
export type Mode = (typeof MODES)[number];

export interface VenueStatus { id: string; enabled: boolean; hasAdapter: boolean; liveEnabled: boolean; maxAccounts: number; markets: number; error: string | null }

/* ---------- settings (apps/worker/src/settings/*) ---------- */

export interface VenueSettings { enabled: boolean; liveEnabled: boolean; maxAccounts: number; takerFee: number; makerFee: number }
export interface AccountOverride {
  mode?: Mode;
  enabled?: boolean;
  strategy?: StrategyFamily;
  sizeUsd?: number;
  leverage?: number;
  timeframe?: string;
  orderStyle?: "market" | "limit";
  note?: string;
}
/** Section objects are open-ended: the Settings page renders them from `fields`, not from this type. */
export interface DeskSettings {
  [section: string]: unknown;
  venues: Record<string, VenueSettings>;
  accounts: Record<string, AccountOverride>;
}
export interface FieldDesc {
  path: string;
  section: string;
  label: string;
  kind: "number" | "list" | "venues" | "select";
  options?: string[];
  scale?: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  help?: string;
}
/** apps/worker/src/optimizer/* */
export interface OptimizerOverride { sizeUsd?: number; leverage?: number; timeframe?: string; orderStyle?: "market" | "limit" }
export interface OptimizerProposal {
  id: string; ts: number; accountId: string; action: "scale_up" | "reseed"; reason: string; score: number; from?: string;
  before: OptimizerOverride; set: OptimizerOverride; status: "pending" | "applied" | "rejected"; decidedAt?: number;
}
export interface OptimizerScore { accountId: string; venue: string; strategy: string; score: number; optScore: number; costPerPoint: number | null; netUsd: number; points: number | null; volumeUsd: number }
export interface OptimizerView { scores: OptimizerScore[]; proposals: OptimizerProposal[]; lastPlannedAt: number | null; config: { pointValueUsd: number; everyDays: number; autoApply: "on" | "off" }; note?: string }

/** apps/worker/src/points/rules.ts */
export interface VenuePointsRules {
  venue: string;
  program: string;
  status: "live" | "none" | "unknown";
  cadence?: string;
  drivers: { driver: string; weight: "primary" | "secondary"; evidence: "verified" | "guess"; note: string }[];
  caps: string[];
  boosts: { name: string; value: string; how: string }[];
  playbook: string[];
  source: string;
  verifiedAt?: string;
}
export interface PointsRulesResponse { rules: VenuePointsRules[]; advice: { accountId: string; venue: string; message: string }[]; note?: string }
export interface PresetInfo { name: string; description?: string; builtIn: boolean; createdAt: number }
export interface SettingsResponse {
  settings: DeskSettings;
  defaults: DeskSettings;
  fields: FieldDesc[];
  presets: PresetInfo[];
  confirmPhrase: string;
  gates: { liveTrading: boolean; dryRun: boolean };
  accounts: { id: string; wallet: string; venue: string }[];
}
export interface SettingsChange { path: string; from: unknown; to: unknown }
export interface ChangeLogEntry { id: string; ts: number; kind: "update" | "preset" | "revert" | "reset"; note?: string; changes: SettingsChange[] }
export interface FillRow { mode: string; idempotencyKey: string; accountId: string; venue: string; symbol: string; side: "buy" | "sell"; sizeBase: number; px: number; feeUsd: number; maker: boolean; ts: number }

export interface PointsEntry {
  week: string;
  accountId: string;
  wallet: string;
  venue: string;
  strategy: string;
  volumeUsd: number;
  makerVolumeUsd: number;
  avgOpenInterestUsd: number;
  feesUsd: number;
  pnlUsd: number;
  tradeCount: number;
  activeDays: number;
  points: number;
  note?: string;
}

export const POINTS_FEATURES = ["volumeUsd", "makerVolumeUsd", "avgOpenInterestUsd", "feesUsd", "pnlUsd", "tradeCount", "activeDays"] as const;
export type PointsFeature = (typeof POINTS_FEATURES)[number];

export interface PointsModel {
  venue: string;
  rows: number;
  coefficients: Record<PointsFeature, number>;
  correlation: Record<PointsFeature, number>;
  r2: number;
  pointsPer1kVolume: number;
  pointsPerUsdFees: number;
  topDriver: PointsFeature;
}
export type PointsModelResult = PointsModel | { venue: string; rows: number; note: string };
export interface LabHypothesisFit { id: string; label: string; param?: number; c: number; r2: number; spearman: number }
export interface LabWeekFit {
  week: string;
  venue: string;
  accounts: number;
  points: number;
  volumeUsd: number;
  pointsPer1kVolume: number;
  best: LabHypothesisFit | null;
  ranking: LabHypothesisFit[];
  makerMultiplier: number | null;
  oiWeight: number | null;
  carryOverErrorPct: number | null;
  flags: string[];
}
export interface LabVenue { venue: string; weeks: LabWeekFit[]; verdict: string }
export interface LabAssignment { accountId: string; wallet: string; venue: string; arm: string; label: string; tests: string; volumeUsd: number; makerVolumeUsd: number; avgOiUsd: number; trades: number; activeDays: number }
export interface PointsLabResponse { labs: LabVenue[]; plans: { venue: string; arms: LabAssignment[] }[]; note?: string }
export const isFittedModel = (m: PointsModelResult): m is PointsModel => "r2" in m;

export interface BacktestParams {
  latencyMs: number;
  extraSlipBps: number;
  legFailProb: number;
  makerQueueShare: number;
  staleBookMs: number;
  seed: number;
}

export interface BacktestReport {
  strategy: string;
  params: BacktestParams;
  ticks: number;
  from: number;
  to: number;
  pnlUsd: number;
  feesUsd: number;
  volumeUsd: number;
  volumeByVenue: Record<string, number>;
  costPer1mVolumeUsd: number;
  maxDrawdownUsd: number;
  orders: number;
  fills: number;
  makerFills: number;
  failedLegs: number;
  equity?: { t: number; v: number }[];
  args?: { strategy: string; venues: string[]; symbols: string[]; synthetic: boolean };
}
