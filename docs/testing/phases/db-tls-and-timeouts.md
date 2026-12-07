# DB TLS verification + outbound timeouts (OSI review follow-up)

## ที่มา
ตรวจระบบตาม OSI 7 ชั้น (2026-12-07): ชั้น 6 พบว่าแอปเชื่อม Supabase แบบเข้ารหัสแต่ **ไม่ตรวจ cert** (`rejectUnauthorized: false`) และ Supabase ยัง **ไม่บังคับ SSL**; ชั้น 7 พบการเรียก API ภายนอกบางจุดไม่มี timeout

## สิ่งที่ทำ
- **Supabase › Database › Settings › Enforce SSL on incoming connections = ON** (ทำใน dashboard 2026-12-07; ตรวจแล้วแอปและเว็บ production ยังใช้งานได้)
- `src/lib/dbTls.ts` — `dbSsl()`: Supabase = TLS + ตรวจ cert กับ Supabase Root 2021 CA + ตรวจชื่อ host (verify-full); localhost/CI = ไม่ใช้ SSL · `dbConnectionString()` ย้ายมาจาก `prisma.ts`
- `src/constants/supabaseCa.ts` — CA สาธารณะ (SHA-256 `80:70:25:AD:…:CA:FA`, หมดอายุ 2031-04-26)
- `src/lib/googleClient.ts` — googleapis ตั้ง timeout 30 วินาที (Gmail, system mail, Chat space create, People search ใช้ตัวนี้)
- `OUTBOUND_TIMEOUT_MS` (10 วินาที) — Google Chat/People ผ่าน axios และ LINE rich menu (`fetch` + `AbortSignal.timeout`)

## ตรวจก่อนเปลี่ยน (อ่านอย่างเดียว, `SELECT 1`)
| การเชื่อม | ไม่มี CA | มี CA (verify-ca) | มี CA + ตรวจชื่อ host (verify-full) |
|---|---|---|---|
| pooler 6543 | ❌ `SELF_SIGNED_CERT_IN_CHAIN` | ✅ | ✅ |
| direct 5432 | — | ✅ | ✅ |

หลังเปิด Enforce SSL ทดสอบซ้ำ verify-full ✅ ทั้งสองพอร์ต และเว็บ production ตอบ 200

## Rollback
- โค้ด: revert PR (กลับไปไม่ตรวจ cert)
- ถ้า Supabase เปลี่ยน CA จน DB เชื่อมไม่ได้: ดาวน์โหลด cert ใหม่จาก dashboard มาแทน `SUPABASE_ROOT_CA_2021`
- Enforce SSL: ปิดได้ใน dashboard (ไม่แนะนำ)

## ยังไม่ทำ (สคริปต์ที่รันมือ ไม่ใช่ตัวแอป)
`scripts/cleanup-orphans.js`, `scripts/db/fold-subcodes-into-tasks.ts`, `scripts/db/import-summary-plan.ts`, `scripts/line/richmenu-sync.mjs` ยังตั้ง `rejectUnauthorized: false` — เข้ารหัสอยู่แต่ไม่ตรวจ cert

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/lib/__tests__/dbTls.test.ts` | Supabase = ตรวจ cert + host, localhost = ไม่ใช้ SSL, fingerprint/วันหมดอายุของ CA, ตัด sslmode |
| CI E2E | (เดิมทั้งหมด) | Postgres ในเครื่องยังเชื่อมได้แบบไม่ใช้ SSL |
