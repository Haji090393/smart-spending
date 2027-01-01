import { plain } from './money.js';

// Words are written without accents. The longest match wins, so "nuoc giat"
// (detergent) beats "nuoc". Where a row names several labels, the first one
// the person has is used.
const WORDS = {
  'Eating out|Food & drink|Meals|Groceries':
    'an sang,an trua,an toi,an uong,com,com tam,pho,bun,banh mi,lau,nuong,bbq,buffet,kfc,lotteria,jollibee,mcdonald,pizza,lunch,breakfast,dinner,food,restaurant,nha hang,quan an,shopeefood,grabfood,befood,snack,tiep khach',
  'Cafés & bars|Eating out|Food & drink|Meals|Groceries':
    'tra sua,tra da,ca phe,cafe,coffee,cf,highlands,phuc long,starbucks,katinat,the coffee house,cong ca phe,tea,bar,wine,wine bar,pub,cocktail,nhau,bia,beer',
  'Groceries|Food & drink':
    'gao,rau,thit,ca,trung,sua,trai cay,dau an,nuoc mam,mi goi,duong,muoi,sieu thi,winmart,vinmart,bach hoa xanh,bhx,co op,coopmart,co opmart,big c,go!,lotte mart,aeon,mega market,groceries,grocery,market,di cho,rice,eggs,milk,vegetables,fruit,meat',
  'Home supplies|Laundry & home':
    'nuoc giat,bot giat,nuoc xa,nuoc rua chen,nuoc lau san,giat ui,giat la,laundry,detergent,giay ve sinh,khan giay,tui rac,dau goi,sua tam,kem danh rang,toilet paper,shampoo,soap,cleaning',
  'Rent|Home bills|Bills': 'tien nha,tien tro,thue nha,rent',
  'Home bills|Bills':
    'tien dien,dien luc,evn,tien nuoc,cap nuoc,internet,wifi,fpt,vnpt,electricity,electricity bill,water bill,bill,hoa don dien',
  'Phone|Home bills|Bills':
    'viettel,mobifone,vinaphone,vietnamobile,nap dien thoai,tien dien thoai,cuoc dien thoai,the cao,phone bill,phone',
  'Subscriptions|Software|Home bills|Bills':
    'icloud,google one,google photos,gg photos,google photo,gg photo,chatgpt,openai,claude,claudeai,claude ai,anthropic,netflix,spotify,youtube premium,apple com bill,subscription,subscriptions',
  'Transport|Shipping':
    'grab,be,xanh sm,xanhsm,green sm,greensm,gojek,taxi,xe om,xang,petrolimex,petrol,gas,gui xe,parking,xe buyt,bus,ve xe,metro,sua xe',
  'Travel|Transport|Entertainment|Fun': 've tau,ve may bay,flight,train ticket',
  'Travel|Outings|Entertainment|Fun': 'du lich,khach san,travel,hotel,booking',
  'Self-care|Health|Entertainment|Fun':
    'goi dau,massage,mat xa,spa,cat toc,lam toc,nhuom toc,uon toc,nail,nails,lam mong,haircut,hair wash,salon,barber,facial,cham soc da',
  'Medical|Medicine|Health': 'thuoc,nha thuoc,pharmacity,long chau,an khang,pharmacy,medicine',
  'Medical|Check-ups|Health': 'benh vien,phong kham,kham,kham benh,nha khoa,hospital,doctor,dentist',
  'Fitness|Gym|Health': 'gym,yoga,pilates',
  'Shopping|Toys & clothes': 'shopee,lazada,tiki,tiktok,tiktok shop,my pham,skincare,cosmetics',
  'Fashion|Shopping|Toys & clothes':
    'uniqlo,zara,quan ao,ao,ao dai,giay,dep,tui xach,thoi trang,clothes,shoes,fashion',
  'Entertainment|Fun|Outings':
    'entertainment,fun,giai tri,xem phim,cgv,galaxy cinema,phim,karaoke,game,steam,movie,cinema,concert',
  'Gifts|Entertainment|Fun': 'qua,qua tang,mung cuoi,gift',
  Parents: 'bieu bo me,bo me,ba me,parents',
  Charity: 'tu thien,quyen gop,donation,charity',
  'Courses|School fees': 'khoa hoc,hoc phi,course,tuition',
  'School fees|Courses': 'tien hoc,school',
  Books: 'sach,nha sach,fahasa,book,books',
  'Toys & clothes': 'do choi,toy,toys',
  Childcare: 'bim,ta giay,trong tre,diapers,babysitter',
  'Emergency fund|Reserve fund': 'quy khan cap,quy du phong,emergency',
  'Saving|Emergency fund': 'tiet kiem,gui tiet kiem,saving,savings',
  Investment: 'dau tu,chung khoan,co phieu,chung chi quy,mua vang,investment,stocks',
  Insurance: 'bao hiem,insurance',
  Goods: 'nhap hang,hang hoa,stock',
  Packaging: 'bao bi,dong goi,packaging',
  Shipping: 'phi ship,giao hang,ghn,ghtk,ahamove,shipping',
  Ads: 'quang cao,facebook ads,google ads,tiktok ads,ads',
  Salaries: 'tra luong,luong nhan vien,salary',
  Software: 'phan mem,hosting,ten mien,domain,software',
  Tax: 'thue gtgt,thue mon bai,nop thue,tax',
};
const KEYWORDS = Object.entries(WORDS)
  .flatMap(([names, words]) => words.split(',').map((word) => [word, names.split('|')]))
  .sort((a, b) => b[0].length - a[0].length);

// "Chợ" is a market and "cho" is "for", so only the first one is kept as a
// word for groceries. Without accents, "di cho" still means the market.
const clean = (text) =>
  ` ${plain(
    String(text ?? '')
      .normalize('NFC')
      .replace(/(?<!\p{L})chợ(?!\p{L})/giu, 'market')
      .replace(/^\s*cho\s*$/i, 'market'),
  )
    .replace(/[^\p{L}\p{N}!]+/gu, ' ')
    .trim()} `;

const keywordIn = (words) => KEYWORDS.find(([word]) => words.includes(` ${word} `))?.[0].length ?? 0;

// What this person chose before: for the same shop or note, else for a shorter
// one inside this text, so "client coffee" also covers "client coffee with An".
// A longer keyword wins, so "nuoc giat" is not taken for an earlier "nuoc".
export function learnedLabel(text, labels, history = []) {
  const words = clean(text);
  if (!words.trim()) return null;
  const known = new Set(labels.map((l) => l.id));
  let best = null;
  for (const s of history) {
    if (!known.has(s.label_id)) continue;
    for (const past of [s.shop, s.note].filter(Boolean).map(clean)) {
      if (past === words) return s.label_id;
      const size = past.trim().length;
      if (size >= 3 && size > (best?.size ?? 0) && words.includes(past)) best = { size, id: s.label_id };
    }
  }
  return best && best.size >= keywordIn(words) ? best.id : null;
}

// Suggests a label id: what this person chose before, then a label named in
// the text, then the keyword list. The newest choice comes first in history.
export function suggestLabel(text, labels, history = []) {
  const words = clean(text);
  if (!words.trim()) return null;
  const past = learnedLabel(text, labels, history);
  if (past) return past;
  const named = labels.find((l) => words.includes(clean(l.name)));
  if (named) return named.id;
  for (const [word, names] of KEYWORDS) {
    if (!words.includes(` ${word} `)) continue;
    const label = names.map((name) => labels.find((l) => l.name === name)).find(Boolean);
    if (label) return label.id;
  }
  return null;
}
