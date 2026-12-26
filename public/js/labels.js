import { plain } from './money.js';

export const DEFAULT_LABELS = [
  ['Food & drink', '🍜'], ['Groceries', '🛒'], ['Laundry & home', '🧺'], ['Bills', '💡'],
  ['Transport', '🛵'], ['Health', '💊'], ['Shopping', '🛍️'], ['Fun', '🎬'],
].map(([name, icon], position) => ({ name, icon, position }));

// Words are written without accents. The longest match wins, so "nuoc giat"
// (detergent) beats "nuoc".
const WORDS = {
  'Food & drink': 'an sang,an trua,an toi,com,pho,bun,banh mi,tra sua,ca phe,cafe,coffee,cf,highlands,phuc long,starbucks,kfc,lotteria,pizza,lunch,breakfast,dinner,tea,food,restaurant,nha hang,quan an,shopeefood,grabfood,nhau,bia,beer,snack',
  Groceries: 'gao,rau,thit,ca,trung,sua,trai cay,dau an,nuoc mam,mi goi,duong,muoi,sieu thi,winmart,vinmart,bach hoa xanh,bhx,co op,coopmart,big c,go!,lotte mart,aeon,mega market,groceries,grocery,market,cho,rice,eggs,milk,vegetables,fruit,meat',
  'Laundry & home': 'nuoc giat,bot giat,nuoc xa,nuoc rua chen,nuoc lau san,giat ui,giat la,laundry,detergent,giay ve sinh,khan giay,tui rac,dau goi,sua tam,kem danh rang,toilet paper,shampoo,soap,cleaning',
  Bills: 'tien dien,dien luc,evn,tien nuoc,cap nuoc,internet,wifi,fpt,vnpt,viettel,mobifone,vinaphone,nap dien thoai,tien nha,tien tro,rent,electricity,water bill,phone bill,bill,hoa don dien,netflix,spotify',
  Transport: 'grab,be,xanh sm,gojek,taxi,xe om,xang,petrolimex,petrol,gas,gui xe,parking,xe buyt,bus,ve xe,ve tau,ve may bay,metro,sua xe',
  Health: 'thuoc,nha thuoc,pharmacity,long chau,an khang,benh vien,phong kham,kham,nha khoa,hospital,doctor,pharmacy,medicine,dentist,gym',
  Shopping: 'shopee,lazada,tiki,tiktok shop,uniqlo,quan ao,ao,giay,dep,my pham,clothes,shoes,skincare,cosmetics',
  Fun: 'xem phim,cgv,galaxy cinema,phim,karaoke,game,steam,du lich,movie,cinema,concert,travel,qua,gift',
};
const KEYWORDS = Object.entries(WORDS)
  .flatMap(([label, words]) => words.split(',').map((word) => [word, label]))
  .sort((a, b) => b[0].length - a[0].length);

const clean = (text) => ` ${plain(text).replace(/[^\p{L}\p{N}!]+/gu, ' ').trim()} `;

// Suggests a label id: first what this person chose before for the same shop
// or note, then a label named in the text, then the keyword list.
export function suggestLabel(text, labels, history = []) {
  const words = clean(text);
  if (!words.trim()) return null;
  const known = new Set(labels.map((l) => l.id));
  const past = history.find((s) => known.has(s.label_id) && [s.shop, s.note].some((t) => t && clean(t) === words));
  if (past) return past.label_id;
  const named = labels.find((l) => words.includes(clean(l.name)));
  if (named) return named.id;
  for (const [word, name] of KEYWORDS) {
    if (!words.includes(` ${word} `)) continue;
    const label = labels.find((l) => l.name === name);
    if (label) return label.id;
  }
  return null;
}
