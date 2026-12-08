# Dependency fix — unzipper advisory (GHSA-2756-j7rr-9464)

CI ขั้น `npm audit --omit=dev --audit-level=high` fail ตั้งแต่ advisory ใหม่ของ `unzipper` (<= 0.12.3, Zip Slip) ที่มากับ `exceljs@4.4.0` → CI ข้าม Build / E2E ทุก PR

## แก้
| จุด | เดิม | แก้ |
|---|---|---|
| `package.json` overrides | `exceljs > unzipper` 0.10.14 | `"unzipper": "^0.12.5"` ใต้ `exceljs` (ไม่ลด exceljs เป็น 1.7.0 ตามที่ `npm audit fix --force` เสนอ) |
| Build | unzipper 0.12 มี `require('@aws-sdk/client-s3')` ใน `Open.s3_v3()` → Turbopack หาโมดูลไม่เจอ | `turbopack.resolveAlias` ใน `next.config.ts` ชี้ไป `src/lib/stubs/awsClientS3.ts` (โยน error ถ้าถูกเรียก) แทนการติดตั้ง AWS SDK |

แอปใช้ exceljs แค่ "เขียน" ไฟล์ (Export Excel, Activity log export) ไม่ได้อ่าน `.xlsx` จากผู้ใช้ จึงไม่เคยใช้โค้ดของ unzipper จริง แต่ audit ยังนับ

คงเหลือ: 5 moderate (`glob` ผ่าน `archiver`) — ไม่ทำให้ CI fail

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/exceljsCompat.test.ts` | exceljs เขียน/โหลด workbook, unzipper ตัวที่ exceljs ใช้เปิดไฟล์ที่ exceljs เขียนได้, เวอร์ชัน unzipper ≥ 0.12.4 |
| CI | `npm audit --omit=dev --audit-level=high` | exit 0 |
| Build | `npm run build` | ผ่าน (resolveAlias) |

หมายเหตุ: `ExcelJS.stream.xlsx.WorkbookReader` ของ exceljs 4.4.0 อ่านไฟล์ที่ exceljs เขียนเองไม่ได้ ทั้งกับ unzipper 0.10 และ 0.12 (บั๊กของ exceljs ไม่เกี่ยวกับการ override) — แอปไม่ได้ใช้

## Rollback
Revert PR (ไม่มี migration)
