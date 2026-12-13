// Representative CPU workload for fast-anything profiling. No network, no secrets.
import { searchUniverse, UNIVERSE } from "../src/lib/universe.ts";
import { momentum, rankByMomentum, dedupeForexReciprocals, defaultScanSet } from "../src/lib/yahoo.ts";
import { estimateCosts, costGatePasses } from "../src/lib/costs.ts";
import { evidenceSummary, decisionsToCsv } from "../src/lib/ledger.ts";
import { summarizePortfolio } from "../src/lib/portfolio.ts";

let sink = 0;
const queries = ["bitcoin","yen","france","apple","gold","oil","nasdaq","euro","tesla","bank",""];
for (let r=0;r<300;r++) for (const q of queries) sink += searchUniverse(q).length;

const closesList = Array.from({length:877},(_,k)=>Array.from({length:252},(_,i)=>100+Math.sin(i/17+k)*10+i*0.01));
for (let r=0;r<200;r++) for (const c of closesList) sink += momentum(c).mom;

const rows = UNIVERSE.map((i,k)=>({ticker:i.symbol,available:true,momentumPct:Math.sin(k)*50,momentum_excluded:!!i.momentumExcluded}));
for (let r=0;r<2000;r++) sink += (rankByMomentum([...rows] as Parameters<typeof rankByMomentum>[0])[0].momentumPct ?? 0);
for (let r=0;r<2000;r++) sink += dedupeForexReciprocals(UNIVERSE).length + defaultScanSet().length;

for (let r=0;r<200;r++) for (const i of UNIVERSE) { const c=estimateCosts({category:i.category,kind:i.kind,symbol:i.symbol,currency:"USD",amountEur:1000}); sink += costGatePasses(c)?1:0; }

const decisions = Array.from({length:5000},(_,k)=>({id:String(k),created_at:"2026-01-01",symbol:"AAPL",category:k%3?"companies":"crypto",kind:null,verdict:k%10?"NO_TRADE":"BUY",verdict_gates_only:k%5?"NO_TRADE":"BUY",verdict_gates_deepseek:"NO_TRADE",verdict_gates_jev:"BUY",deterministic_pass:k%5===0,amount_eur:50,price_at_decision:100,currency:"USD",deepseek:{verdict:"HOLD",model:"m",prompt_version:"v1"},jev:{p:0.6,p_min:0.55,model:"j",prompt_version:"v1"},cost_measurement:{round_trip_bps:100,complete:true,schedule_version:"v1"},reasons:["cost_gate","risk"],gate_set_version:"v1",durability:"ephemeral"}));
const outcomes = decisions.map((d,k)=>({decision_id:d.id,horizon_bars:21,net_excess_return:Math.sin(k)*0.02,jev_event:k%2===0}));
for (let r=0;r<200;r++) sink += evidenceSummary(decisions as Parameters<typeof evidenceSummary>[0], outcomes as Parameters<typeof evidenceSummary>[1]).n_decisions;
for (let r=0;r<100;r++) sink += decisionsToCsv(decisions as Parameters<typeof decisionsToCsv>[0]).length;

const raw={clientPortfolio:{credit:10000,positions:Array.from({length:200},(_,k)=>({positionID:k,instrumentID:k,amount:100,unrealizedPnL:{pnL:k-100},isBuy:true,units:1,openRate:10,currentRate:11})),orders:[],history:[]}};
for (let r=0;r<2000;r++) sink += summarizePortfolio(raw).positions.length;
console.log("sink",sink);
