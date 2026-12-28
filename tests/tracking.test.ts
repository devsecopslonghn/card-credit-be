import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentSchedule, resolveTracking, rewardProgress, validateTracking } from '../shared/tracking.js';
import { summarize, type Card, type Ledger } from '../shared/domain.js';
const card:Card={id:'sample',name:'Sacombank Amex',openingDebt:1000,debtBasis:'outstanding',statementDay:null,dueDate:null,dueAsOf:null,dueAmount:null,profile:{issuer:null,product:null,artUrl:null,terms:null,sourceUrl:null,verifiedOn:null,notes:'Lịch chủ thẻ xác nhận 28/12/2026: sao kê ngày 7 hằng tháng; hạn thanh toán 25 ngày kể từ sao kê. Ngày đến hạn và số tiền của từng kỳ cần đối chiếu thực tế. 28/12/2026 chủ thẻ báo cashback kỳ này: đã full; chưa ghi thực nhận.'}};
const ledger:Ledger={openingDate:'2026-12-27',openingCash:1000,monthlyPersonalBudget:null,cards:[card],entries:[]};
test('owner schedule and reward note are read as dated metadata, never cash or a verified due',()=>{
 assert.deepEqual(paymentSchedule(card,'2026-12-28'),{statementDay:7,paymentDays:25,lastStatement:'2026-12-07',nextStatement:'2027-01-07',estimatedDue:'2027-01-01'});
 assert.equal(card.dueAmount,null);assert.equal(rewardProgress(ledger,card,'2026-12-28').status,'full');
 assert.equal(rewardProgress(ledger,card,'2027-01-07').status,'full');assert.equal(rewardProgress(ledger,card,'2027-01-08').status,'stale');
 assert.equal(rewardProgress(ledger,card,'2026-12-27').status,'unknown');
 assert.equal(summarize(ledger,'2026-12').netLedgerAssets,0);assert.equal(summarize(ledger,'2026-12').creditProfit.realised,0);
 assert.equal(card.statementDay,null);assert.equal(card.tracking,undefined);
});
test('calendar reward closes independently of statement; unknown cycle and later purchases require refresh',()=>{
 const spark={...card,name:'Techcombank Spark',profile:{...card.profile!,notes:'28/12/2026 chủ thẻ báo cashback kỳ này: 0đ; chưa ghi thực nhận.'}};
 const obs=resolveTracking(spark).tracking.observation;
 assert.equal(obs?.cycleEnd,'2026-12-31');assert.equal(rewardProgress({...ledger,cards:[spark]},spark,'2027-01-01').status,'stale');
 const cake={...spark,name:'Cake Premium'};assert.equal(resolveTracking(cake).tracking.observation?.cycleEnd,null);
 assert.equal(rewardProgress({...ledger,cards:[cake]},cake,'2026-12-28').status,'zero');
 assert.equal(rewardProgress({...ledger,cards:[cake]},cake,'2026-12-29').status,'stale');
 assert.equal(rewardProgress({...ledger,entries:[{id:'new',date:'2026-12-29',kind:'self_purchase',cardId:card.id,amount:100,commission:0,referenceId:null,note:''}]},card,'2026-12-29').status,'stale');
});
test('structured tracking overrides legacy notes, handles leap days and rejects invalid dates',()=>{
 const structured={...card,statementDay:31,tracking:{paymentDays:15,observation:null}};
 assert.equal(paymentSchedule(structured,'2028-02-29').lastStatement,'2028-02-29');
 assert.equal(paymentSchedule(structured,'2028-02-29').estimatedDue,'2028-03-15');
 assert.equal(resolveTracking(structured).tracking.observation,null);
 assert.throws(()=>validateTracking({paymentDays:0,observation:null},'2026-12-28'));
 assert.throws(()=>validateTracking({paymentDays:25,observation:{status:'full',asOf:'2026-12-29',cycleEnd:null}},'2026-12-28'));
 assert.deepEqual(validateTracking({paymentDays:25,observation:{status:'zero',asOf:'2026-12-28',cycleEnd:'2026-12-31'}},'2026-12-28'),{paymentDays:25,observation:{status:'zero',asOf:'2026-12-28',cycleEnd:'2026-12-31'}});
});
