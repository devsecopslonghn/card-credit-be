import type { Card, Ledger } from './domain.js';
import { projectRewardCycle, rewardPolicies, suggestedPolicy, type RewardUnit } from './rewards.js';

// Owner-reported progress is intentionally separate from financial entries and
// bank-confirmed reward accounting. A full/zero report supplies no spend totals.
export type RewardObservation = { status: 'full' | 'zero'; asOf: string; cycleEnd: string | null };
export type CardTracking = { paymentDays: number | null; observation: RewardObservation | null };
export type PaymentSchedule = { statementDay: number | null; paymentDays: number | null; lastStatement: string | null; nextStatement: string | null; estimatedDue: string | null };
export type RewardProgress = {
  status: 'full' | 'zero' | 'projected' | 'stale' | 'unknown';
  source: 'owner' | 'estimate' | 'unknown';
  asOf: string | null; cycleEnd: string | null;
  lastStatus: RewardObservation['status'] | null;
  unit: RewardUnit | null;
  buckets: { name: string; used: number; cap: number; remaining: number }[];
};
const iso=(d:Date)=>d.toISOString().slice(0,10);
export const validTrackingDate=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&iso(new Date(s))===s;
export const addDays=(s:string,days:number)=>iso(new Date(Date.parse(s)+days*86400000));
function monthDay(date:string,delta:number,day:number){
  const d=new Date(date+'T00:00:00Z');
  const y=d.getUTCFullYear(),m=d.getUTCMonth()+delta;
  return iso(new Date(Date.UTC(y,m,Math.min(day,new Date(Date.UTC(y,m+1,0)).getUTCDate()))));
}
function noteDate(day:string,month:string,year:string){
  const s=year+'-'+month+'-'+day;return validTrackingDate(s)?s:null;
}
// Exact, dated legacy owner-note format written by the previous release. It
// supplies only allowlisted numbers/enums, never arbitrary text or directives.
export function resolveTracking(card:Card):{statementDay:number|null;tracking:CardTracking}{
  if(card.tracking)return {statementDay:card.statementDay,tracking:card.tracking};
  const note=card.profile?.notes??'';
  const schedule=note.match(/(?:^| )Lịch chủ thẻ xác nhận (\d{2})\/(\d{2})\/(\d{4}): sao kê ngày (\d{1,2}) hằng tháng; hạn thanh toán (\d{1,2}) ngày kể từ sao kê\./u);
  const hasSchedule=!!schedule&&!!noteDate(schedule[1],schedule[2],schedule[3])&&Number(schedule[4])>=1&&Number(schedule[4])<=31&&Number(schedule[5])>=1&&Number(schedule[5])<=60;
  const statementDay=hasSchedule?Number(schedule![4]):card.statementDay;
  const paymentDays=hasSchedule?Number(schedule![5]):null;
  const reported=note.match(/(?:^| )(\d{2})\/(\d{2})\/(\d{4}) chủ thẻ báo cashback kỳ này: (đã full|0đ); chưa ghi thực nhận\./u);
  const asOf=reported?noteDate(reported[1],reported[2],reported[3]):null;
  const observation:RewardObservation|null=asOf?{status:reported![4]==='đã full'?'full':'zero',asOf,cycleEnd:nominalRewardEnd(card.name,statementDay,asOf)}:null;
  return {statementDay,tracking:{paymentDays,observation}};
}
export function paymentSchedule(card:Card,on:string):PaymentSchedule{
  const {statementDay,tracking:{paymentDays}}=resolveTracking(card);
  if(statementDay===null)return {statementDay,paymentDays,lastStatement:null,nextStatement:null,estimatedDue:null};
  const thisMonth=monthDay(on,0,statementDay);
  const lastStatement=thisMonth<=on?thisMonth:monthDay(on,-1,statementDay);
  const nextStatement=thisMonth>=on?thisMonth:monthDay(on,1,statementDay);
  return {statementDay,paymentDays,lastStatement,nextStatement,estimatedDue:paymentDays===null?null:addDays(lastStatement,paymentDays)};
}
export function nominalRewardEnd(name:string,statementDay:number|null,on:string):string|null{
  const policy=suggestedPolicy(name);if(!policy)return null;
  if(rewardPolicies[policy].cycle==='calendar')return monthDay(on,0,31);
  if(statementDay===null)return null;
  const date=monthDay(on,0,statementDay);return date>=on?date:monthDay(on,1,statementDay);
}
export function rewardProgress(ledger:Ledger,card:Card,on:string):RewardProgress{
  const {tracking:{observation}}=resolveTracking(card);
  const cycle=ledger.rewards?.cycles.find(c=>c.cardId===card.id&&c.start<=on&&c.end>=on);
  const policy=cycle?.policyId??suggestedPolicy(card.name);
  const unit=policy?rewardPolicies[policy].unit:null;
  const empty={status:'unknown' as const,source:'unknown' as const,asOf:null,cycleEnd:null,lastStatus:null,unit,buckets:[]};
  // A newer complete reconciled calculation can supply numeric cap progress.
  // Never sum overlapping cap buckets or count uncapped categories as full.
  if(cycle){
    const p=projectRewardCycle(ledger,cycle);
    const available=Object.entries(p.remainingByBucket).filter((r):r is [string,number]=>r[1]!==null);
    const capped=available.map(([name,remaining])=>{const used=name==='total'?p.knownAmount:(p.buckets[name]??0);return {name,used,remaining,cap:used+remaining};}).filter(b=>b.cap>0);
    if(p.complete&&capped.length&&(!observation||cycle.through!==null&&cycle.through>=observation.asOf)){
      return {status:'projected',source:'estimate',asOf:cycle.through,cycleEnd:cycle.end,lastStatus:null,unit,buckets:capped};
    }
  }
  if(!observation||observation.asOf>on)return empty;
  const expired=observation.cycleEnd!==null&&on>observation.cycleEnd;
  const purchaseIds=new Set(ledger.entries.filter(e=>e.cardId===card.id&&['personal','self_purchase','for_other'].includes(e.kind)).map(e=>e.id));
  const laterActivity=ledger.entries.some(e=>e.date>observation.asOf&&e.date<=on&&((e.cardId===card.id&&['personal','self_purchase','for_other','cashback_reversal_card','cashback_reversal_cash'].includes(e.kind))||(e.kind==='refund'&&purchaseIds.has(e.referenceId??''))));
  // For unknown cycle boundaries do not label a previous-date report current.
  const unknownOld=observation.cycleEnd===null&&on!==observation.asOf;
  return {status:expired||unknownOld||laterActivity?'stale':observation.status,source:'owner',asOf:observation.asOf,cycleEnd:observation.cycleEnd,lastStatus:observation.status,unit,buckets:[]};
}
export function validateTracking(raw:unknown,today:string):CardTracking{
 const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
 if(!isObject(raw)||Object.keys(raw).length!==2||!Object.hasOwn(raw,'paymentDays')||!Object.hasOwn(raw,'observation')||
   !(raw.paymentDays===null||typeof raw.paymentDays==='number'&&Number.isInteger(raw.paymentDays)&&raw.paymentDays>=1&&raw.paymentDays<=60))throw new Error('Invalid card tracking');
 const o=raw.observation;
 if(o!==null&&(!isObject(o)||Object.keys(o).length!==3||!['full','zero'].includes(String(o.status))||!validTrackingDate(o.asOf)||o.asOf>today||
  !(o.cycleEnd===null||validTrackingDate(o.cycleEnd)&&o.cycleEnd>=o.asOf&&o.cycleEnd<=addDays(o.asOf,62))))throw new Error('Invalid reward observation');
 return {paymentDays:raw.paymentDays as number|null,observation:o===null?null:{status:(o as RewardObservation).status,asOf:(o as RewardObservation).asOf,cycleEnd:(o as RewardObservation).cycleEnd}};
}
