import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, type Ledger, type Entry } from '../shared/domain.js';
import { validateLedger } from '../shared/validation.js';
const date='2026-12-27';
const base:Ledger={openingDate:'2024-01-01',openingCash:10000000,monthlyPersonalBudget:null,cards:[{id:'sample',name:'Sample card',openingDebt:5000000,debtBasis:'outstanding',statementDay:null,dueDate:null,dueAmount:null,dueAsOf:null}],entries:[]};
const e=(id:string,kind:Entry['kind'],amount:number,cardId:string|null=null,referenceId:string|null=null,commission=0):Entry=>({id,kind,amount,cardId,referenceId,commission,date,note:''});
const calc=(entries:Entry[])=>summarize(validateLedger({...base,entries}),'2026-12');
test('self purchases need own debit top-up, not personal budget or third-party funds; top-up and card payment preserve net assets',()=>{
 const charge=e('own','self_purchase',715000,'sample');
 const a=calc([charge]);assert.equal(a.knownDebt,5715000);assert.equal(a.cash,10000000);assert.equal(a.outstandingSelfFunding,715000);assert.equal(a.outstandingReceivables,0);assert.equal(a.netLedgerAssets,5000000);assert.equal(a.monthly.personalSpend,0);
 const top=e('top','self_topup',715000,null,'own');
 const b=calc([charge,top]);assert.equal(b.cash,10715000);assert.equal(b.outstandingSelfFunding,0);assert.equal(b.netLedgerAssets,5000000);
 const c=calc([charge,top,e('pay','card_payment',5715000,'sample')]);assert.equal(c.cash,5000000);assert.equal(c.knownDebt,0);assert.equal(c.netLedgerAssets,5000000);assert.equal(c.creditProfit.realised,0);
});
test('merchant refund after own debit top-up creates surplus owed back, not realised profit',()=>{
 const charge=e('own','self_purchase',1000000,'sample'),top=e('top','self_topup',1000000,null,'own'),refund=e('refund','refund',400000,null,'own');
 const a=calc([charge,top,refund]);assert.equal(a.outstandingSelfFunding,0);assert.equal(a.selfFundingSurplus,400000);assert.equal(a.netLedgerAssets,5000000);assert.equal(a.creditProfit.realised,0);
 const b=calc([charge,top,refund,e('ret','self_return',400000,null,'own')]);assert.equal(b.cash,10600000);assert.equal(b.selfFundingSurplus,0);assert.equal(b.netLedgerAssets,5000000);
 assert.throws(()=>calc([charge,e('invalid','self_return',1,null,'own')]),/Self funding return exceeds/);
});
test('realised reward, commitment commission, fees, withdrawals and contributed capital remain separate',()=>{
 const entries=[e('p','for_other',2000000,'sample',null,100000),e('r','reimbursement',1900000,null,'p'),e('c','cashback_card',400000,'sample'),e('fee','card_fee',20000,'sample'),e('out','profit_draw',200000),e('cap','capital_in',500000),e('capout','capital_out',100000)];
 const a=calc(entries);assert.equal(a.creditProfit.realised,280000);assert.equal(a.creditProfit.withdrawn,200000);assert.equal(a.creditProfit.retained,80000);assert.equal(a.creditProfit.capitalIn,500000);assert.equal(a.creditProfit.capitalOut,100000);assert.equal(a.monthly.personalSpend,0);
 const b=calc([...entries,e('rev','cashback_reversal_card',100000,'sample')]);assert.equal(b.creditProfit.retained,-20000);assert.equal(b.creditProfit.withdrawable,0);
});
