import assert from 'node:assert/strict';
import test from 'node:test';
import { type Ledger, type Entry, summarize } from '../shared/domain.js';
import { projectRewardCycle, validateRewards, type PolicyId, type RewardCycle, type RewardFact, type Category, } from '../shared/rewards.js';

const start='2026-12-01', end='2026-12-31';
const base:Ledger={openingDate:'2024-01-01',openingCash:10000000,monthlyPersonalBudget:null,cards:[{id:'card',name:'Thẻ mẫu',openingDebt:0,debtBasis:'outstanding',statementDay:null,dueDate:null,dueAsOf:null,dueAmount:null}],entries:[]};
type Tx=[amount:number,category:Category,mcc:string,date?:string,ord?:number|null];
function fixture(policyId:PolicyId,txs:Tx[],options:Partial<RewardCycle>={},selected:RewardFact['selected']=null){
  const cycle:RewardCycle={cardId:'card',policyId,start,end,tier:null,selected:[],through:'2026-11-30',qualifyingSpend:0,buckets:{},confirmedEarned:null,availablePoints:null,...options};
  const entries:Entry[]=[],facts:RewardFact[]=[];
  txs.forEach(([amount,category,mcc,date='2026-12-05',dayOrder=null],i)=>{
    entries.push({id:'purchase'+i,date,kind:'personal',amount,cardId:'card',commission:0,referenceId:null,note:''});
    facts.push({entryId:'purchase'+i,postedOn:date,mcc,category,eligibility:'confirmed',qualifiesSpend:'yes',channel:'domestic',selected,dayOrder});
  });
  const ledger:Ledger={...base,entries,rewards:{cycles:[cycle],facts}};
  return {ledger,cycle,p:projectRewardCycle(ledger,cycle)};
}

test('Amex total cap and Platinum shared cap with minimum, uncapped base',()=>{
  const a=fixture('sacom-amex-2026-12',[[4000000,'airline','4511'],[2000000,'agency','4722']]);
  assert.equal(a.p.estimatedEarned,1000000);assert.equal(a.p.remainingByBucket.all,0);
  const b=fixture('sacom-platinum-2026-09',[[4000000,'land','4121'],[200000,'supermarket','5411'],[1000000,'other','5812'],[99000,'land','4121']]);
  assert.equal(b.p.estimatedEarned,683900);assert.equal(b.p.buckets.boost,680000);assert.equal(b.p.rows[3].amount,0);
});
test('UOB and Max reward points stay separate from cash; Max cap depends on plan',()=>{
  const a=fixture('uob-one-2026-12',[[6000000,'land','4121'],[1000000,'insurance','6300'],[100000,'other','5812']]);
  assert.equal(a.p.unit,'points');assert.equal(a.p.estimatedEarned,600300);
  const b=fixture('vib-max-2026-12',[[15000000,'airline','4511'],[1000000,'other','5411']],{tier:'elite',selected:['travel']});
  assert.equal(b.p.estimatedEarned,1500000);assert.equal(b.p.remainingByBucket.total,0);
  assert.equal(summarize(b.ledger,'2026-12').monthly.cashback,0);
});
test('Supreme threshold, shared special cap, recurring independent, crossing old baseline is unresolved',()=>{
  const a=fixture('shinhan-supreme-2026-12',[[14000000,'insurance','6300'],[1000000,'marketplace','5262'],[200000,'subscription','5815']]);
  assert.equal(a.p.estimatedEarned,1010000);assert.equal(a.p.buckets.recurring,50000);
  const b=fixture('shinhan-supreme-2026-12',[[2000000,'insurance','6300']]);
  assert.equal(b.p.estimatedEarned,null);assert.equal(b.p.knownAmount,6000);
  const c=fixture('shinhan-supreme-2026-12',[[1000000,'insurance','6300','2026-12-10']],{through:'2026-12-09',qualifyingSpend:14500000,buckets:{special:300000}});
  assert.ok(c.p.issues.some(x=>x.includes('hồi tố')));assert.equal(c.p.estimatedEarned,null);
});
test('HSBC combined cap, explicit exclusion, calendar cycle and Spark expiration',()=>{
  const h=fixture('hsbc-live-2026-03',[[4000000,'dining','5812'],[2000000,'shopping','5311'],[1000000,'other','5411']],{tier:'base'});
  assert.equal(h.p.estimatedEarned,200000);assert.equal(h.p.rows[2].amount,0);
  const s=fixture('spark-2026-11',[[9000000,'travel','4511']],{tier:'salary40'},'travel');
  assert.equal(s.p.estimatedEarned,1000000);assert.equal(s.p.unit,'u-point');
  const expired=fixture('spark-2026-11',[[9000000,'travel','4511','2027-01-04']],{tier:'salary40',start:'2027-01-01',end:'2027-01-31',through:'2026-12-31'},'travel');
  assert.equal(expired.p.estimatedEarned,null);
  assert.ok(expired.p.issues.some(x=>x.includes('hiệu lực')));
});
test('Cake Freedom caps per category and grocery order; Premium caps and eligible spend',()=>{
  const f=fixture('cake-premium-2026-12',[[250000,'supermarket','5411','2026-12-05',1],[250000,'supermarket','5411','2026-12-05',2],[100000,'dining','5812'],[5000000,'other','5999']],{tier:'freedom',selected:['supermarket','dining']});
  assert.equal(f.p.estimatedEarned,60000);assert.equal(f.p.buckets.supermarket,50000);assert.equal(f.p.buckets.dining,10000);
  const p=fixture('cake-premium-2026-12',[[10000000,'airline','4511','2026-12-05',1],[10000000,'airline','4511','2026-12-05',2],[1000000,'airline','4511','2026-12-05',3]],{tier:'premium1',selected:['travel']});
  assert.equal(p.p.estimatedEarned,100000);
  const missing=fixture('cake-premium-2026-12',[[20000000,'airline','4511']],{tier:'premium1',selected:['travel']});
  assert.equal(missing.p.estimatedEarned,null);
});
test('unknown baseline, missing evidence, historical opening and refund never become certain forecast',()=>{
  const {ledger,cycle}=fixture('sacom-amex-2026-12',[[100000,'airline','4511']],{through:null,buckets:null,qualifyingSpend:null});
  assert.equal(projectRewardCycle(ledger,cycle).estimatedEarned,null);
  const history=fixture('sacom-amex-2026-12',[[100000,'airline','4511']]);
  const missing={...history.ledger,rewards:{cycles:[history.cycle],facts:[]}};
  assert.equal(projectRewardCycle(missing,history.cycle).estimatedEarned,null);
  assert.equal(projectRewardCycle({...history.ledger,openingDate:'2026-12-04'},history.cycle).estimatedEarned,null);
  history.ledger.entries.push({id:'refund',date:'2026-12-06',kind:'refund',amount:10000,cardId:null,commission:0,referenceId:'purchase0',note:''});
  assert.equal(projectRewardCycle(history.ledger,history.cycle).estimatedEarned,null);
});
test('reward metadata validation preserves legacy optional structure, rejects invalid overlaps and dangling evidence',()=>{
  const {ledger,cycle}=fixture('sacom-amex-2026-12',[[100000,'airline','4511']]);
  const ids=new Set(['card']);
  assert.deepEqual(validateRewards(ledger.rewards,ids,ledger.entries,'2026-12-28'),ledger.rewards);
  assert.throws(()=>validateRewards({cycles:[cycle,cycle],facts:[]},ids,ledger.entries,'2026-12-28'),/Overlapping/);
  assert.throws(()=>validateRewards({cycles:[cycle],facts:[{...ledger.rewards!.facts[0],entryId:'dangling'}]},ids,ledger.entries,'2026-12-28'),/purchase reference/);
});
test('actual cashback reversal affects debt/cash and realized rewards, not estimates',()=>{
  const l={...base,entries:[
    {id:'a',date:start,kind:'cashback_card',amount:20000,cardId:'card',commission:0,referenceId:null,note:''},
    {id:'b',date:start,kind:'cashback_reversal_card',amount:5000,cardId:'card',commission:0,referenceId:null,note:''},
    {id:'c',date:start,kind:'cashback_cash',amount:10000,cardId:'card',commission:0,referenceId:null,note:''},
    {id:'d',date:start,kind:'cashback_reversal_cash',amount:2000,cardId:'card',commission:0,referenceId:null,note:''}
  ] as Entry[]};
  const s=summarize(l,'2026-12');assert.equal(s.monthly.cashback,23000);assert.equal(s.cash,10008000);assert.equal(s.cards[0].outstanding,-15000);
});
