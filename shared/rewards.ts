import type { Ledger, Entry } from './domain.js';

// Estimates are a separate projection; no rule here changes card debt or cash.
// Policy IDs are immutable versions. Historical cycles retain their original ID.
export const policyIds = ['sacom-amex-2026-12','sacom-platinum-2026-09','uob-one-2026-12','vib-max-2026-12','shinhan-supreme-2026-12','hsbc-live-2026-03','spark-2026-11','cake-premium-2026-12'] as const;
export type PolicyId = typeof policyIds[number];
export const categories = ['travel','airline','hotel','agency','land','supermarket','fashion','shopping','marketplace','electronics','education','books','hospital','insurance','dining','entertainment','subscription','online','convenience','professional','cinema','special','other'] as const;
export type Category = typeof categories[number];
export const tiers = ['starter','plus','pro','elite','base','salary20','salary40','payroll','freedom','premium1','premium2','premium3'] as const;
export type Tier = typeof tiers[number];
export type RewardUnit = 'vnd' | 'points' | 'u-point';
export type RewardCycle = {
  cardId: string; policyId: PolicyId; start: string; end: string;
  tier: Tier | null; selected: Category[];
  // End-of-day baseline. Null buckets mean the bank's accrued/cap usage isn't
  // known. An explicitly confirmed empty object means zero before that day.
  through: string | null; qualifyingSpend: number | null;
  buckets: Record<string, number> | null;
  confirmedEarned: number | null; availablePoints: number | null;
};
export type RewardFact = {
  entryId: string; postedOn: string | null; mcc: string | null;
  category: Category | null; eligibility: 'confirmed' | 'excluded' | 'unknown';
  qualifiesSpend: 'yes' | 'no' | 'unknown';
  channel: 'domestic' | 'foreign-pos' | 'foreign-online' | 'unknown';
  selected: Category | null;
  dayOrder: number | null;
};
export type RewardData = { cycles: RewardCycle[]; facts: RewardFact[] };

type Policy = {
  id: PolicyId; name: string; unit: RewardUnit; cycle: 'statement' | 'calendar';
  version: string; validFrom?: string; validTo?: string; source: string;
  categories: Category[]; selectable: Category[]; tiers: Tier[]; buckets: string[];
  terms: string; payout: string; fee: string; excludedMcc: string[];
};
const policies: Policy[] = [
  {id:'sacom-amex-2026-12',name:'Sacombank Amex',unit:'vnd',cycle:'statement',version:'2026-12-28',
    source:'https://www.sacombank.com.vn/content/dam/sacombank/files/ca-nhan/the/tin-dung/PL_Quy_dinh_hoan_tien_CreditAmex.pdf',
    categories:['travel','airline','hotel','agency','other'],selectable:[],tiers:[],buckets:['all'],
    terms:'20% du lịch đúng MCC; 10% POS nước ngoài; 5% online nước ngoài; 0,5% khác. Trần chung 1.000.000/kỳ, tối thiểu 10.000 tiền hoàn; giao dịch tiêu dùng hợp lệ đã kết toán.',
    payout:'Ghi có thẻ ngày 20–25 tháng tiếp theo.',fee:'599.000đ/năm theo biểu phí công bố.',excludedMcc:['6211','7800','7801','7802','9406','7995','5944','4900']},
  {id:'sacom-platinum-2026-09',name:'Sacombank Platinum Cashback',unit:'vnd',cycle:'statement',version:'2026-12-28',
    source:'https://www.sacombank.com.vn/content/dam/sacombank/files/ca-nhan/the/tin-dung/Quy-dinh-hoan-tien-Visa-PlatinumCashback.pdf',
    categories:['land','supermarket','convenience','other'],selectable:[],tiers:[],buckets:['boost','base'],
    terms:'16,8% di chuyển; 6,8% siêu thị/cửa hàng tiện lợi cùng trần 680.000/kỳ; 0,39% khác không giới hạn. Giao dịch tối thiểu 100.000, tiền hoàn tối thiểu 10.000/kỳ. Loại trừ giao dịch đại lý, kinh doanh/trục lợi.',
    payout:'Ghi có thẻ ngày 15–25 tháng tiếp theo.',fee:'599.000đ/năm theo biểu phí công bố.',
    excludedMcc:['6211','7800','7801','7802','7995','9754','9406','4829','6010','6011','6050','6051','6530','6538','5094','5944','5542','4900','4814','4816','4899','5816','6513','7311','7399','8999','9311','9399','9402','5968','5960','5541','5965']},
  {id:'uob-one-2026-12',name:'UOB One',unit:'points',cycle:'statement',version:'2026-12-28',
    source:'https://www.uob.com.vn/personal/cards/credit-card/cashback/one-card.html',
    categories:['land','subscription','insurance','shopping','fashion','other'],selectable:[],tiers:[],buckets:['boost','base'],
    terms:'10% vận tải; 5% định kỳ; 3% bảo hiểm; 2% mua sắm thời trang/TM, chung trần 600.000 điểm/kỳ; 0,3% khác. Quy đổi ít nhất 1.000.000 điểm, bước 100.000; hạn 3 năm theo quý.',
    payout:'Điểm được ghi sau kết toán; quy đổi qua UOB TMRW, ghi nhận tiền khi thực nhận.',fee:'1.200.000đ/năm chưa VAT (xét ưu đãi riêng).',excludedMcc:['4900','5541','5542']},
  {id:'vib-max-2026-12',name:'VIB Max',unit:'points',cycle:'statement',version:'2026-12-28',
    source:'https://www.vib.com.vn/vn/max-card/diem-thuong-hoan-tien',
    categories:['shopping','travel','airline','hotel','agency','dining','entertainment','online','special','other'],
    selectable:['shopping','travel','dining','entertainment','online'],tiers:['starter','plus','pro','elite'],buckets:['normal','special'],
    terms:'Gói Starter/Plus/Pro/Elite 0,5/5/8/10% nhóm đã chọn, 0,1% ngoài nhóm hợp lệ. Trần 500k/500k/1tr/1,5tr điểm/kỳ; giao dịch đặc biệt tối đa 10k điểm/kỳ; điểm hạn 6 tháng; gói gia hạn 3 kỳ. Chỉ tiêu dùng cá nhân của chính chủ thẻ.',
    payout:'Điểm ghi trên Max/sao kê; quy đổi theo giá trị trên Max.',fee:'Elite 1 triệu/3 kỳ, Plus 300k, Pro 500k; phí thẻ 5k/tháng (Starter miễn phí); xét hoàn phí riêng.',excludedMcc:['4900','4814']},
  {id:'shinhan-supreme-2026-12',name:'Shinhan Supreme',unit:'points',cycle:'statement',version:'2026-12-28',
    source:'https://shinhan.com.vn/public/uploads/card/2026/Supreme%20Card/T%26C_Point%20Accumulation%20Program_Supreme%20Card_VN.pdf',
    categories:['marketplace','electronics','education','books','hospital','insurance','subscription','other'],selectable:[],tiers:[],buckets:['special','base','recurring'],
    terms:'12% TMĐT/điện máy/giáo dục/nhà sách, 6% bệnh viện/bảo hiểm. Tổng chi hợp lệ dưới 3tr: 0,3%; 3–<15tr: trần đặc biệt 300k; ≥15tr: 1tr; đặc biệt đã hết trần không tích thêm. Netflix/Spotify/ChatGPT 50%, riêng 50k/kỳ. Điểm hạn 3 năm.',
    payout:'Điểm ghi tại sao kê kỳ tiếp theo. Từ 02/11/2026 đổi tiền về tài khoản thanh toán Shinhan, không trả trực tiếp dư nợ (thông báo ngân hàng).',fee:'550.000đ/năm; kiểm tra hoàn phí thực tế.',excludedMcc:[]},
  {id:'hsbc-live-2026-03',name:'HSBC Live+',unit:'vnd',cycle:'calendar',version:'2026-12-28',validFrom:'2026-03-06',
    source:'https://www.hsbc.com.vn/content/dam/hsbc/hbvn/documents/vi/credit-cards/tcs-hsbc-live-plus-credit-card-vn.pdf',
    categories:['dining','shopping','entertainment','other'],selectable:[],tiers:['base','payroll'],buckets:['boost','entertainment','base'],
    terms:'Ăn uống/mua sắm 6% hoặc 8% khi HSBC xác nhận nhận lương hợp lệ; chung trần 200.000/tháng dương lịch. Giải trí 1%, khác 0,3% hợp lệ không giới hạn. MCC 5411, 4111, 6012 loại trừ. Tiền hoàn không trừ nghĩa vụ sao kê đã chốt.',
    payout:'Ghi có thẻ sau ngày sao kê, chỉ ghi nhận khi thấy giao dịch thưởng.',fee:'880.000đ/năm; xác minh ưu đãi miễn phí.',excludedMcc:['5411','4111','6012','7801']},
  {id:'spark-2026-11',name:'Techcombank Spark',unit:'u-point',cycle:'calendar',version:'2026-12-28',validFrom:'2026-11-21',validTo:'2026-12-31',
    source:'https://techcombank.com/content/dam/techcombank/public-site/promo_file/the-le-chuong-trinh-khach-hang-than-thiet-tai-techcombank-12092026.pdf',
    categories:['travel','airline','hotel','agency','fashion','supermarket','dining','online','other'],selectable:['travel','fashion','supermarket','dining','online'],tiers:['base','salary20','salary40'],buckets:['all'],
    terms:'LƯƠNG+ tháng trước: cơ bản/20–<40tr/≥40tr. Du lịch/thời trang 8/10/12%, siêu thị/ăn uống/online 2/4/6%, khác 0,1%; trần 500k/700k/1tr U-Point/tháng. Chọn 1 nhóm/ngày theo ghi nhận ngân hàng. Thể lệ này chỉ đến 31/12/2026.',
    payout:'U-Point, không mặc định là tiền mặt; xác minh đổi quyền lợi trong OneU.',fee:'699.000đ/năm từ 15/11/2026; xét hoàn phí riêng.',excludedMcc:[]},
  {id:'cake-premium-2026-12',name:'Cake Premium',unit:'vnd',cycle:'statement',version:'2026-12-28',
    source:'https://static.cake.vn/homepage/premium_CC_LDP_DKDK_VER_2_UPDATE_16_9_497e2eda0c/premium_CC_LDP_DKDK_VER_2_UPDATE_16_9_497e2eda0c.png',
    categories:['marketplace','agency','fashion','supermarket','dining','land','convenience','insurance','hotel','professional','airline','cinema','education','electronics','travel','other'],
    selectable:['supermarket','dining','land','convenience','insurance','hotel','professional','airline','cinema','education','electronics','travel'],tiers:['freedom','premium1','premium2','premium3'],
    buckets:['marketplace','agency','fashion','supermarket','dining','land','convenience','insurance','hotel','professional','airline','cinema','premium'],
    terms:'Freedom 20% 3 nhóm cố định + 2 chọn, 200k/nhóm, 1tr/kỳ, tổng chi hợp lệ ≥5tr; <200k cap 10k/giao dịch, ≥200k cap 50k; siêu thị 1/ngày. Premium 20% một nhóm, ≥20tr/kỳ, 2 giao dịch đầu/ngày; Tier1/2/3 cap 2/5/10tr, 50/100/200k/giao dịch; CASA bình quân kỳ trước Tier2 ≥200tr, Tier3 ≥500tr. Lựa chọn mới thường từ kỳ sau.',
    payout:'Ghi có thẻ tại ngày chốt sao kê kỳ sau, ngày làm việc kế nếu nghỉ.',fee:'300.000đ/3 kỳ; xét miễn theo chi tiêu ≥20tr/tháng liên tục 3 tháng.',excludedMcc:['4900','4111','5541']}
];
export const rewardPolicies = Object.fromEntries(policies.map(p => [p.id,p])) as Record<PolicyId,Policy>;
export function suggestedPolicy(name: string): PolicyId | null {
  const n=name.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  if (n.includes('sacom') && n.includes('amex')) return policyIds[0];
  if (n.includes('sacom') && n.includes('platinum') && n.includes('cash')) return policyIds[1];
  if (n.includes('uob') && n.includes('one')) return policyIds[2];
  if (n.includes('vib') && n.includes('max')) return policyIds[3];
  if (n.includes('shinhan') && n.includes('supreme')) return policyIds[4];
  if (n.includes('hsbc') && n.includes('live')) return policyIds[5];
  if (n.includes('spark')) return policyIds[6];
  if (n.includes('cake') && n.includes('premium')) return policyIds[7];
  return null;
}
const isNum=(v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=1_000_000_000_000;
const obj=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const d=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const exact=(o:Record<string,unknown>,fields:string[])=>Object.keys(o).length===fields.length&&fields.every(key=>Object.hasOwn(o,key));
const isCategory=(x:unknown):x is Category=>categories.includes(x as Category);
const isTier=(x:unknown):x is Tier=>tiers.includes(x as Tier);
const nullable=(x:unknown):x is number|null=>x===null||isNum(x);
const subtractDay=(date:string)=>new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
function nextMonthStart(date:string) { const n=new Date(date); n.setUTCMonth(n.getUTCMonth()+1); return n.toISOString().slice(0,10); }
export function validateRewardCycle(raw:unknown, cards:Set<string>, today:string):RewardCycle {
  if (!obj(raw)||!exact(raw,['cardId','policyId','start','end','tier','selected','through','qualifyingSpend','buckets','confirmedEarned','availablePoints'])|| typeof raw.cardId!=='string'||!cards.has(raw.cardId)||
      !policyIds.includes(raw.policyId as PolicyId)||!d(raw.start)||!d(raw.end)||raw.start>raw.end||
      Date.parse(raw.end)-Date.parse(raw.start)>31*86400000||raw.start>today||
      !(raw.tier===null||isTier(raw.tier))||!Array.isArray(raw.selected)||!raw.selected.every(isCategory)||
      new Set(raw.selected).size!==raw.selected.length||!(raw.through===null||(d(raw.through)&&raw.through>=subtractDay(raw.start)&&raw.through<=raw.end&&raw.through<=today))||
      !nullable(raw.qualifyingSpend)||!nullable(raw.confirmedEarned)||!nullable(raw.availablePoints)||
      !(raw.buckets===null||obj(raw.buckets))) throw new Error('Invalid reward cycle');
  const p=rewardPolicies[raw.policyId as PolicyId];
  if (p.cycle==='calendar' && (raw.start.slice(8)!=='01'||raw.end!==subtractDay(nextMonthStart(raw.start)))) throw new Error('Calendar reward cycle must match the month');
  if (raw.tier!==null&&!p.tiers.includes(raw.tier)) throw new Error('Invalid reward tier');
  if (raw.selected.some(x=>!p.selectable.includes(x))||raw.selected.length>2||
      (p.id!=='cake-premium-2026-12'&&raw.selected.length>1)) throw new Error('Invalid reward selection');
  if (p.id==='cake-premium-2026-12'&&raw.tier==='freedom'&&raw.selected.some(x=>['education','electronics','travel'].includes(x))) throw new Error('Invalid Freedom selection');
  if (p.id==='cake-premium-2026-12'&&raw.tier?.startsWith('premium')&&(raw.selected.length>1||raw.selected.some(x=>!['education','electronics','travel'].includes(x)))) throw new Error('Invalid Premium selection');
  if (raw.through===null&&(raw.buckets!==null||raw.qualifyingSpend!==null)) throw new Error('Reward baseline date required');
  if (raw.buckets!==null) {
    if (Object.keys(raw.buckets).length>p.buckets.length||Object.entries(raw.buckets).some(([k,v])=>!p.buckets.includes(k)||!isNum(v))) throw new Error('Invalid reward buckets');
    if (raw.through===subtractDay(raw.start)&&(Object.values(raw.buckets).some(Number)||raw.qualifyingSpend!==0&&raw.qualifyingSpend!==null)) throw new Error('New cycle baseline must be zero');
  }
  // Canonical stable keys and no unknown fields: preserves checksum on backup.
  return {cardId:raw.cardId,policyId:p.id,start:raw.start,end:raw.end,tier:raw.tier as Tier|null,selected:[...raw.selected],
    through:raw.through as string|null,qualifyingSpend:raw.qualifyingSpend,buckets:raw.buckets===null?null:Object.fromEntries(p.buckets.filter(k=>Object.hasOwn(raw.buckets as object,k)).map(k=>[k,(raw.buckets as Record<string,number>)[k]])),
    confirmedEarned:raw.confirmedEarned,availablePoints:raw.availablePoints};
}
export function validateRewardFact(raw:unknown, entries:Map<string,Entry>, today:string):RewardFact {
  if(!obj(raw)||!exact(raw,['entryId','postedOn','mcc','category','eligibility','qualifiesSpend','channel','selected','dayOrder'])||typeof raw.entryId!=='string'||
    !(raw.postedOn===null||(d(raw.postedOn)&&raw.postedOn<=today))||
    !(raw.mcc===null||typeof raw.mcc==='string'&&/^\d{4}$/.test(raw.mcc))||
    !(raw.category===null||isCategory(raw.category))||!['confirmed','excluded','unknown'].includes(String(raw.eligibility))||
    !['yes','no','unknown'].includes(String(raw.qualifiesSpend))||!['domestic','foreign-pos','foreign-online','unknown'].includes(String(raw.channel))||
    !(raw.selected===null||isCategory(raw.selected))||!(raw.dayOrder===null||(isNum(raw.dayOrder)&&raw.dayOrder>=1&&raw.dayOrder<=10000))) throw new Error('Invalid reward evidence');
  const entry=entries.get(raw.entryId);
  if(!entry||!entry.cardId||!['personal','self_purchase','for_other'].includes(entry.kind)||raw.postedOn!==null&&raw.postedOn<entry.date)throw new Error('Invalid reward purchase reference');
  if(raw.eligibility==='confirmed'&&(raw.postedOn===null||raw.mcc===null||raw.category===null)) throw new Error('Confirmed reward evidence requires posting date, MCC and category');
  if(raw.eligibility==='excluded'&&raw.qualifiesSpend==='yes') throw new Error('Excluded transaction cannot qualify');
  return {entryId:raw.entryId,postedOn:raw.postedOn as string|null,mcc:raw.mcc as string|null,category:raw.category as Category|null,
    eligibility:raw.eligibility as RewardFact['eligibility'],qualifiesSpend:raw.qualifiesSpend as RewardFact['qualifiesSpend'],channel:raw.channel as RewardFact['channel'],selected:raw.selected as Category|null,dayOrder:raw.dayOrder as number|null};
}
export function validateRewards(raw:unknown,cards:Set<string>,entries:Entry[],today:string):RewardData {
  if(!obj(raw)||!exact(raw,['cycles','facts'])||!Array.isArray(raw.cycles)||!Array.isArray(raw.facts)||raw.cycles.length>1200||raw.facts.length>20000)throw new Error('Invalid reward data');
  const cycles=raw.cycles.map(r=>validateRewardCycle(r,cards,today)).sort((a,b)=>a.cardId<b.cardId?-1:a.cardId>b.cardId?1:a.start<b.start?-1:a.start>b.start?1:0);
  for(let i=1;i<cycles.length;i++) if(cycles[i].cardId===cycles[i-1].cardId&&cycles[i].start<=cycles[i-1].end)throw new Error('Overlapping reward cycles');
  const byId=new Map(entries.map(e=>[e.id,e])), ids=new Set<string>();
  const facts=raw.facts.map(r=>{const f=validateRewardFact(r,byId,today); if(ids.has(f.entryId))throw new Error('Duplicate reward evidence');ids.add(f.entryId);return f;}).sort((a,b)=>a.entryId<b.entryId?-1:a.entryId>b.entryId?1:0);
  return {cycles,facts};
}

// Only exact, reviewed MCC examples are compiled. Where a category is not
// represented here, the owner must provide the category reported by the bank;
// unknown evidence remains unknown rather than guessing from merchant names.
const mccGroups: Record<PolicyId, Partial<Record<Category,string[]>>> = {
 'sacom-amex-2026-12': {airline:['4511'],hotel:['7011'],agency:['4722']},
 'sacom-platinum-2026-09': {land:['4121','4131','5969','4789'],supermarket:['5411','5499','5722','9751','5311']},
 'uob-one-2026-12': {land:['4121','4789'],subscription:['4899','5815','5816','5817','5818','5968'],insurance:['5960','6300'],shopping:['5094','5137','5139','5611','5621','5631','5641','5651','5655','5661','5681','5691','5697','5698','5699','5941','5944','5948','5949','7251','7296','7631','5311']},
 'vib-max-2026-12': {airline:['4511'],agency:['4722'],hotel:['7011'],dining:['5812','5814']},
 'shinhan-supreme-2026-12': {marketplace:['5262'],electronics:['5732','5722'],education:['8211','8220','8241'],hospital:['8062'],insurance:['6300'],books:['5942']},
 'hsbc-live-2026-03': {dining:['5812','5813','5814'],shopping:['5137','5262','5311','5399','5611','5621','5651','5655','5661','5691','5948','5977','4812'],entertainment:['4899','5735','5815','5817','5818','7829','7832','7841']},
 'spark-2026-11': {airline:['4511'],agency:['4722'],hotel:['7011'],supermarket:['5411'],dining:['5812','5814']},
 'cake-premium-2026-12': {marketplace:['5262'],agency:['4722'],fashion:['5611'],supermarket:['5411'],dining:['5812','5814'],land:['4121'],convenience:['5499'],insurance:['6300'],hotel:['7011'],professional:['8999'],airline:['4511'],cinema:['7832'],education:['8211','8220'],electronics:['5732','5722']}
};
const travelCategories = new Set<Category>(['travel','airline','hotel','agency']);
function sameCategory(a:Category,b:Category) {
  return a===b||a==='travel'&&travelCategories.has(b)||b==='travel'&&travelCategories.has(a)||
    ['shopping','fashion'].includes(a)&&['shopping','fashion'].includes(b)||
    ['supermarket','convenience'].includes(a)&&['supermarket','convenience'].includes(b);
}
function knownCategory(p:Policy,mcc:string):Category|null {
  for(const [k,codes] of Object.entries(mccGroups[p.id])) if(codes?.includes(mcc))return k as Category;
  return null;
}
const selectedGroup=(category:Category)=>travelCategories.has(category)?'travel':category;
const rateAmount=(amount:number,bps:number)=>Math.floor(amount*bps/10000);
type Rule={bps:number; bucket:string; cap:number|null; overall?:number|null; transactionCap?:number; dailyMax?:number};
type Decision={rule:Rule}|{reason:string}|{zero:string};
const rule=(bps:number,bucket:string,cap:number|null,extras:Partial<Rule>={}):Decision=>({rule:{bps,bucket,cap,...extras}});
const reason=(reason:string):Decision=>({reason});
const zero=(zero:string):Decision=>({zero});
function decide(c:RewardCycle,f:RewardFact,amount:number,totalSpend:number|null):Decision {
  const p=rewardPolicies[c.policyId];
  if(f.eligibility==='excluded')return zero('Ngân hàng/owner xác nhận không đủ điều kiện');
  if(f.eligibility!=='confirmed'||!f.mcc||!f.category||!f.postedOn)return reason('Thiếu ngày kết toán/MCC/danh mục hoặc xác nhận điều kiện');
  if(p.validFrom&&f.postedOn<p.validFrom||p.validTo&&f.postedOn>p.validTo)return reason('Chưa có phiên bản thể lệ áp dụng ngày kết toán');
  if(p.excludedMcc.includes(f.mcc))return zero('MCC loại trừ theo thể lệ');
  const category=f.category;
  if(!p.categories.includes(category))return reason('Danh mục không thuộc bộ quy tắc này');
  const known=knownCategory(p,f.mcc);
  // Shinhan recurring is determined by eligible merchant name, not by MCC.
  // Spark/VIB online selection also depends on payment classification.
  if(known&&!sameCategory(known,category)&&category!=='online'&&
     !(p.id==='shinhan-supreme-2026-12'&&category==='subscription'))return reason('MCC và danh mục xác nhận không khớp');
  switch(p.id){
    case 'sacom-amex-2026-12':
      if(travelCategories.has(category))return rule(2000,'all',1000000);
      if(f.channel==='unknown')return reason('Thiếu kênh trong/nước ngoài POS/online');
      return rule(f.channel==='foreign-pos'?1000:f.channel==='foreign-online'?500:50,'all',1000000);
    case 'sacom-platinum-2026-09':
      if(amount<100000)return zero('Giao dịch dưới 100.000đ');
      if(category==='land')return rule(1680,'boost',680000);
      if(category==='supermarket'||category==='convenience')return rule(680,'boost',680000);
      return rule(39,'base',null);
    case 'uob-one-2026-12':
      if(category==='land')return rule(1000,'boost',600000);
      if(category==='subscription')return rule(500,'boost',600000);
      if(category==='insurance')return rule(300,'boost',600000);
      if(category==='shopping'||category==='fashion')return rule(200,'boost',600000);
      return rule(30,'base',null);
    case 'vib-max-2026-12': {
      const t=c.tier;
      if(!t||!['starter','plus','pro','elite'].includes(t))return reason('Chưa xác nhận gói Max');
      const cap=t==='elite'?1500000:t==='pro'?1000000:500000;
      if(category==='special')return rule(10,'special',10000,{overall:cap});
      const selected=f.selected??c.selected[0];
      if(!selected||!p.selectable.includes(selected))return reason('Chưa xác nhận danh mục Max');
      const bps=selectedGroup(category)===selected?(t==='elite'?1000:t==='pro'?800:t==='plus'?500:50):10;
      return rule(bps,'normal',cap,{overall:cap});
    }
    case 'shinhan-supreme-2026-12':
      if(category==='subscription')return rule(5000,'recurring',50000);
      if(category==='other')return rule(30,'base',null);
      if(totalSpend===null)return reason('Chưa đủ dữ liệu chi tiêu hợp lệ cả kỳ');
      if(totalSpend<3000000)return rule(30,'base',null);
      return rule(category==='hospital'||category==='insurance'?600:1200,'special',totalSpend>=15000000?1000000:300000);
    case 'hsbc-live-2026-03':
      if(category==='dining'||category==='shopping'){
        if(c.tier!=='base'&&c.tier!=='payroll')return reason('Chưa xác nhận trạng thái lương HSBC');
        return rule(c.tier==='payroll'?800:600,'boost',200000);
      }
      return rule(category==='entertainment'?100:30,category==='entertainment'?'entertainment':'base',null);
    case 'spark-2026-11': {
      if(!c.tier||!['base','salary20','salary40'].includes(c.tier))return reason('Chưa xác nhận bậc LƯƠNG+ tháng trước');
      const selected=f.selected;
      if(!selected||!p.selectable.includes(selected))return reason('Cần nhóm Spark được đăng ký trong ngày kết toán');
      const cap=c.tier==='salary40'?1000000:c.tier==='salary20'?700000:500000;
      const high=selected==='travel'||selected==='fashion';
      const bps=selectedGroup(category)===selected?(high?(c.tier==='salary40'?1200:c.tier==='salary20'?1000:800):(c.tier==='salary40'?600:c.tier==='salary20'?400:200)):10;
      return rule(bps,'all',cap);
    }
    case 'cake-premium-2026-12': {
      if(c.tier===null)return reason('Chưa chọn Freedom hoặc bậc Premium đã xác minh');
      if(totalSpend===null)return reason('Chưa biết tổng chi tiêu hợp lệ cả kỳ');
      if(c.tier==='freedom'){
        if(c.selected.length!==2)return reason('Freedom cần xác nhận 2 danh mục linh hoạt');
        if(!['marketplace','agency','fashion',...c.selected].includes(category))return zero('Ngoài danh mục Freedom');
        if(totalSpend<5000000)return zero('Chưa đạt chi tiêu hợp lệ 5 triệu');
        return rule(2000,category,200000,{overall:1000000,transactionCap:amount>=200000?50000:10000,...(category==='supermarket'?{dailyMax:1}:{})});
      }
      if(!['premium1','premium2','premium3'].includes(c.tier)||c.selected.length!==1)return reason('Cần bậc CASA Premium và 1 nhóm đã xác nhận');
      if(selectedGroup(category)!==c.selected[0])return zero('Ngoài nhóm Premium');
      if(totalSpend<20000000)return zero('Chưa đạt chi tiêu hợp lệ 20 triệu');
      return rule(2000,'premium',c.tier==='premium1'?2000000:c.tier==='premium2'?5000000:10000000,
        {transactionCap:c.tier==='premium1'?50000:c.tier==='premium2'?100000:200000,dailyMax:2});
    }
  }
}
export type RewardProjection = {
  policyId:PolicyId; unit:RewardUnit; complete:boolean; estimatedEarned:number|null;
  knownAmount:number; incremental:number; qualifyingSpend:number|null;
  issues:string[]; buckets:Record<string,number>; remainingByBucket:Record<string,number|null>;
  confirmedEarned:number|null; availablePoints:number|null;
  postedCashbackDuringCycle:number; commissionDuringCycle:number; feesDuringCycle:number;
  rows:{entryId:string; amount:number|null; reason:string}[];
};
export function projectRewardCycle(ledger:Ledger,c:RewardCycle,preview?:{amount:number; fact:RewardFact}):RewardProjection {
  const p=rewardPolicies[c.policyId], issues=new Set<string>(), rows:RewardProjection['rows']=[];
  const buckets:Record<string,number>=Object.fromEntries(p.buckets.map(k=>[k,c.buckets?.[k]??0]));
  const initial = Object.values(buckets).reduce((a,b)=>a+b,0);
  let qualifyingSpend=c.qualifyingSpend;
  if(c.through===null||c.buckets===null)issues.add('Chưa chốt điểm/cap đã dùng từ app ngân hàng; không giả định bằng 0');
  if(p.validTo&&c.end>p.validTo)issues.add('Thể lệ hết hiệu lực trong kỳ; không tự kéo dài');
  if(p.validFrom&&c.start<p.validFrom)issues.add('Có ngày trước hiệu lực phiên bản thể lệ');
  if(p.tiers.length&&!c.tier)issues.add('Chưa xác nhận bậc/gói nhận ưu đãi');
  const evidence=new Map(ledger.rewards?.facts.map(f=>[f.entryId,f])??[]);
  const candidates:{amount:number;fact:RewardFact;id:string}[]=[];
  const through=c.through??subtractDay(c.start);
  if(c.start<=ledger.openingDate&&through<ledger.openingDate)issues.add('Kỳ bắt đầu trước hoặc tại mốc mở sổ; cần mốc ngân hàng để bổ sung lịch sử còn thiếu');
  const refundedIds=new Set(ledger.entries.filter(e=>e.kind==='refund'&&e.date>through&&e.date<=c.end&&e.referenceId).map(e=>e.referenceId));
  const originalById=new Map(ledger.entries.map(e=>[e.id,e]));
  if([...refundedIds].some(id=>originalById.get(id!)?.cardId===c.cardId))issues.add('Có hoàn/hủy sau mốc: cần đối chiếu cap/điểm và chi tiêu lại với ngân hàng');
  for(const e of ledger.entries){
    if(e.cardId!==c.cardId||!['personal','self_purchase','for_other'].includes(e.kind))continue;
    const fact=evidence.get(e.id);
    if(fact?.postedOn){
      if(fact.postedOn<c.start||fact.postedOn>c.end||fact.postedOn<=through)continue;
    } else if(e.date>c.end||e.date<=through||e.date<c.start)continue;
    if(!fact){
      issues.add('Có giao dịch chưa xác nhận thông tin thưởng');
      rows.push({entryId:e.id,amount:null,reason:'Chưa có dữ liệu MCC/kết toán'});
      qualifyingSpend=null;
      continue;
    }
    if(refundedIds.has(e.id)){
      rows.push({entryId:e.id,amount:null,reason:'Giao dịch hoàn/hủy cần đối chiếu'});
      qualifyingSpend=null;
      continue;
    }
    candidates.push({amount:e.amount,fact,id:e.id});
  }
  if(preview)candidates.push({amount:preview.amount,fact:preview.fact,id:'preview'});
  // Thresholds are determined from the entire known cycle, not one charge.
  for(const {amount,fact} of candidates){
    if(fact.eligibility==='excluded'||(fact.mcc&&p.excludedMcc.includes(fact.mcc)))continue;
    if(fact.postedOn===null||fact.qualifiesSpend==='unknown')qualifyingSpend=null;
    else if(fact.qualifiesSpend==='yes'&&qualifyingSpend!==null)qualifyingSpend+=amount;
  }
  if(c.policyId==='shinhan-supreme-2026-12'&&c.qualifyingSpend!==null&&c.qualifyingSpend>0&&qualifyingSpend!==null&&
    [3000000,15000000].some(t=>c.qualifyingSpend!<t&&qualifyingSpend!>=t))issues.add('Vượt ngưỡng Shinhan: cần chi tiết giao dịch trước mốc để tính lại điểm hồi tố');
  candidates.sort((a,b)=>(a.fact.postedOn??'9999').localeCompare(b.fact.postedOn??'9999')||(a.fact.dayOrder??99999)-(b.fact.dayOrder??99999)||a.id.localeCompare(b.id));
  const usedOrders=new Set<string>();
  const capMap:Record<string,number|null>={}; let overallCap:number|null=null;
  const minGate=c.policyId==='cake-premium-2026-12'?(c.tier==='freedom'?5000000:c.tier?20000000:null):null;
  if(minGate!==null&&(qualifyingSpend===null||qualifyingSpend<minGate))issues.add(qualifyingSpend===null?'Thiếu tổng chi tiêu để xét ngưỡng Cake':'Chưa đạt ngưỡng chi tiêu Cake; phần thưởng hiện chưa đủ điều kiện');
  if(c.policyId==='shinhan-supreme-2026-12'&&qualifyingSpend!==null&&qualifyingSpend<3000000)issues.add('Chưa đạt 3 triệu chi tiêu; nhóm đặc biệt tạm tính 0,3%');
  for(const {fact,amount,id} of candidates){
    const decision=decide(c,fact,amount,qualifyingSpend);
    if('reason'in decision){issues.add(decision.reason);rows.push({entryId:id,amount:null,reason:decision.reason});continue;}
    if('zero'in decision){rows.push({entryId:id,amount:0,reason:decision.zero});continue;}
    const r=decision.rule;
    capMap[r.bucket]=r.cap; if(r.overall!==undefined)overallCap=r.overall;
    if(r.dailyMax!==undefined){
      if(fact.dayOrder===null){const reason='Cần thứ tự giao dịch hợp lệ trong ngày theo Cake';issues.add(reason);rows.push({entryId:id,amount:null,reason});continue;}
      if(fact.dayOrder>r.dailyMax){rows.push({entryId:id,amount:0,reason:'Ngoài số giao dịch được hoàn trong ngày'});continue;}
      const dailyKey=(fact.postedOn??'')+':'+(c.tier==='freedom'?r.bucket:'premium')+':'+fact.dayOrder;
      if(usedOrders.has(dailyKey)){issues.add('Trùng thứ tự giao dịch trong ngày; đối chiếu Cake');rows.push({entryId:id,amount:null,reason:'Trùng thứ tự'});continue;}
      usedOrders.add(dailyKey);
    }
    const gross=rateAmount(amount,r.bps);
    let award=Math.min(gross,r.transactionCap??gross,r.cap===null?gross:Math.max(0,r.cap-(buckets[r.bucket]??0)));
    if(r.overall!==undefined&&r.overall!==null)award=Math.min(award,Math.max(0,r.overall-Object.values(buckets).reduce((a,b)=>a+b,0)));
    buckets[r.bucket]=(buckets[r.bucket]??0)+award;
    rows.push({entryId:id,amount:award,reason:award<gross?'Giới hạn theo thể lệ':'Dự kiến, chưa phải tiền nhận'});
  }
  // Populate cap even without newly tracked charges. Unknown configuration
  // cannot manufacture a remaining cap.
  switch(c.policyId){
    case 'sacom-amex-2026-12':capMap.all=1000000;break;
    case 'sacom-platinum-2026-09':capMap.boost=680000;capMap.base=null;break;
    case 'uob-one-2026-12':capMap.boost=600000;capMap.base=null;break;
    case 'vib-max-2026-12':if(c.tier){overallCap=c.tier==='elite'?1500000:c.tier==='pro'?1000000:500000;capMap.special=10000;}break;
    case 'shinhan-supreme-2026-12':capMap.recurring=50000;capMap.base=null;if(qualifyingSpend!==null&&qualifyingSpend>=3000000)capMap.special=qualifyingSpend>=15000000?1000000:300000;break;
    case 'hsbc-live-2026-03':capMap.boost=200000;capMap.entertainment=null;capMap.base=null;break;
    case 'spark-2026-11':if(c.tier)capMap.all=c.tier==='salary40'?1000000:c.tier==='salary20'?700000:500000;break;
    case 'cake-premium-2026-12':
      if(c.tier==='freedom'){overallCap=1000000;for(const k of ['marketplace','agency','fashion',...c.selected])capMap[k]=200000;}
      else if(c.tier)capMap.premium=c.tier==='premium1'?2000000:c.tier==='premium2'?5000000:10000000;break;
  }
  const total=Object.values(buckets).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(total)||qualifyingSpend!==null&&!Number.isSafeInteger(qualifyingSpend))issues.add('Tổng vượt giới hạn an toàn; đối chiếu lại số liệu');
  if((c.policyId==='sacom-amex-2026-12'||c.policyId==='sacom-platinum-2026-09')&&total>0&&total<10000)issues.add('Dự kiến chưa đạt tối thiểu 10.000đ/kỳ');
  if(Object.entries(capMap).some(([k,cap])=>cap!==null&&(buckets[k]??0)>cap)||overallCap!==null&&total>overallCap)issues.add('Mốc đã dùng vượt trần hiện tại; cần xác minh lại');
  const complete=issues.size===0;
  const remainingByBucket=Object.fromEntries(Object.entries(capMap).map(([k,cap])=>[k,complete&&cap!==null?Math.max(0,cap-(buckets[k]??0)):null]));
  if(overallCap!==null)remainingByBucket.total=complete?Math.max(0,overallCap-total):null;
  let posted=0, commission=0, fees=0;
  for(const e of ledger.entries){
    if(e.date<c.start||e.date>c.end)continue;
    if(e.cardId===c.cardId){
      if(e.kind==='cashback_card'||e.kind==='cashback_cash')posted+=e.amount;
      if(e.kind==='cashback_reversal_card'||e.kind==='cashback_reversal_cash')posted-=e.amount;
      if(e.kind==='card_fee')fees+=e.amount;
      if(e.kind==='for_other')commission+=e.commission;
    }
    if(e.kind==='refund'&&originalById.get(e.referenceId??'')?.cardId===c.cardId)commission-=e.commission;
  }
  return {policyId:p.id,unit:p.unit,complete,estimatedEarned:complete?total:null,knownAmount:total,incremental:total-initial,qualifyingSpend,
    issues:[...issues],buckets,remainingByBucket,confirmedEarned:c.confirmedEarned,availablePoints:c.availablePoints,
    postedCashbackDuringCycle:posted,commissionDuringCycle:commission,feesDuringCycle:fees,rows};
}
