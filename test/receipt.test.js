import test from 'node:test';
import assert from 'node:assert/strict';
import { bestReading, readReceipt } from '../public/js/images/receipt.js';
import { TODAY, lines } from './fixtures.js';

const receipt = `SIÊU THỊ MẪU
12 Đường Ví Dụ, Quận 1
HÓA ĐƠN BÁN HÀNG
Ngày: 25/12/2026 18:42
Gạo thơm ST25 5kg 1 185.000
Nước giặt túi 3,6L 1 142.000
Sữa tươi 1L 2 72.000
TÔÑG CỘNG 399.000
Tiền mặt: 500.000
Tiền thừa: 101.000`;

test('a clean receipt gives shop, date, total and items', () => {
  const r = readReceipt(lines(receipt), TODAY);
  assert.deepEqual([r.kind, r.shop, r.date, r.total], ['receipt', 'SIÊU THỊ MẪU', '2026-12-25', 399000]);
  assert.deepEqual(r.items, [
    { name: 'Gạo thơm ST25 5kg', amount: 185000 },
    { name: 'Nước giặt túi 3,6L', amount: 142000 },
    { name: 'Sữa tươi 1L', amount: 72000 },
  ]);
  assert.deepEqual(r.doubts, []);
});

test('a misread total, a blurry line and a missing date are flagged', () => {
  assert.deepEqual(readReceipt(lines(receipt.replace('399.000', '399.080')), TODAY).doubts, ['sum']);
  assert.deepEqual(readReceipt(lines(receipt, 60), TODAY).doubts, ['blurry']);
  assert.deepEqual(readReceipt(lines(receipt.replace('25/12/2026', '25/12/2029')), TODAY).doubts, ['date']);
});

test('names above the numbers, quantity times price, and discounts', () => {
  const r = readReceipt(
    lines(`CỬA HÀNG MẪU
Ngày 24-12-2026
Trứng gà hộp 10
2 x 35.500 71.000
Giảm giá 11.000
Tổng tiền thanh toán: 60.000đ`),
    TODAY,
  );
  assert.deepEqual(r.items, [{ name: 'Trứng gà hộp 10', amount: 71000 }]);
  assert.equal(r.total, 60000);
  assert.deepEqual(r.doubts, []);
});

test('a payment screenshot gives the payee and message', () => {
  const r = readReceipt(
    lines(`Giao dịch thành công
125.000 VND
12:34 Thứ Sáu 25/12/2026
Tên người nhận
NGUYEN VAN MAU
Nội dung
Tiền ăn trưa
Mã giao dịch
FT26360123456
Số dư: 9.500.000 VND`),
    TODAY,
  );
  assert.deepEqual(
    [r.kind, r.shop, r.note, r.date, r.total],
    ['payment', 'NGUYEN VAN MAU', 'Tiền ăn trưa', '2026-12-25', 125000],
  );
  assert.deepEqual(r.doubts, []);
});

test('a transaction list keeps only money going out', () => {
  const r = readReceipt(
    lines(`Lịch sử giao dịch
25/12/2026
HIGHLANDS COFFEE -59.000 VND
GRAB -32.000 VND
LUONG THANG 12 +15.000.000 VND`),
    TODAY,
  );
  assert.equal(r.kind, 'list');
  assert.deepEqual(r.items, [
    { name: 'HIGHLANDS COFFEE', amount: 59000 },
    { name: 'GRAB', amount: 32000 },
  ]);
});

test('a heading and its value on one line need no colon', () => {
  const r = readReceipt(
    lines(`Chuyển khoản thành công
350,000 VND
08:15 - 24/12/2026
Người chuyển NGUYEN THI MAU
Tên người thụ hưởng TRAN VAN MAU
Nội dung Tien dien`),
    TODAY,
  );
  assert.deepEqual([r.shop, r.note, r.date, r.total], ['TRAN VAN MAU', 'Tien dien', '2026-12-24', 350000]);
  // On a shipping form these are only headings.
  const slip = readReceipt(
    lines('CTY VẬN CHUYỂN MẪU CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nNội dung hàng:\nNgười nhận hàng'),
    TODAY,
  );
  assert.deepEqual([slip.shop, slip.note, slip.total], ['CTY VẬN CHUYỂN MẪU', '', null]);
});

const bill = `QUÁN MẪU
PHIẾU TẠM TÍNH
Giờ vào: 24/12/2026 20:13
Tên món Đ.Giá SL Thành tiền
Khoai tây
chiên (Phần) 70,000 x 1 70,000
Nước suối 35,000 x 2 70,000
(1L)
Tổng tiền: 140,000
Chiết khấu: 0
Phí dịch vụ: 7,000
VAT 10%: 14,700
Tổng cộng: 161,700`;

test('fees and tax sit between the items and the total, and names can wrap', () => {
  const r = readReceipt(lines(bill), TODAY);
  assert.deepEqual([r.shop, r.date, r.total, r.doubts], ['QUÁN MẪU', '2026-12-24', 161700, []]);
  assert.deepEqual(r.items, [
    { name: 'Khoai tây chiên (Phần)', amount: 70000 },
    { name: 'Nước suối (1L)', amount: 70000 },
  ]);
  // The total still has to be near the items.
  assert.deepEqual(readReceipt(lines(bill.replace('161,700', '961,700')), TODAY).doubts, ['sum']);
});

test('each detail is the one most readings agree on', () => {
  const r = bestReading(
    [
      lines(bill.replace('24/12/2026', '24/12/2025')),
      lines(bill.replace('QUÁN MẪU', 'QUÁN NẪU')),
      lines(bill.replace('161,700', '~~')),
    ],
    TODAY,
  );
  assert.deepEqual([r.shop, r.date, r.total, r.doubts], ['QUÁN MẪU', '2026-12-24', 161700, []]);
});

test('a dotted zero read as 9 is repaired only when the items then add up', () => {
  const shop = (a, b, total) => [lines(`QUÁN MẪU\n24/12/2026\nGạo ${a}\nTrứng ${b}\nTổng cộng ${total}`)];
  const r = bestReading(shop('125,990', '25,999', '150,000'), TODAY);
  assert.deepEqual([r.items.map((i) => i.amount), r.total, r.doubts], [[125000, 25000], 150000, []]);
  assert.deepEqual(
    bestReading(shop('125,990', '25,999', '170,000'), TODAY).items.map((i) => i.amount),
    [125990, 25999],
  );
});

test('unreadable text gives no amount and says so', () => {
  const r = readReceipt(lines('~~ ??'), TODAY);
  assert.equal(r.total, null);
  assert.deepEqual(r.doubts, ['date', 'total']);
});

test('several readings: the complete one wins, and disagreement is flagged', () => {
  const lost = lines(receipt.replace('TÔÑG CỘNG 399.000', '~~'));
  assert.deepEqual(
    [bestReading([lost, lines(receipt, 60)], TODAY)].map((r) => [r.total, r.doubts]),
    [[399000, []]],
  );
  const paid = (amount) => lines(`Giao dịch thành công\n${amount} VND\n25/12/2026\nNgười nhận\nMAU`);
  assert.deepEqual(bestReading([paid('446.500'), paid('446.500')], TODAY).doubts, []);
  assert.deepEqual(bestReading([paid('448.500'), paid('446.500')], TODAY).doubts, ['blurry']);
});
