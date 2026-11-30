/**
 * สวิตช์เปิดการส่งแจ้งเตือนออกนอกเว็บ — ปิดไว้ทั้งหมดจนกว่าจะอนุมัติ
 * เปิดได้ทีละตัวด้วย env บน Vercel (ค่า "true")
 *  - DIGEST_EMAIL_ENABLED       อีเมลสรุปปัญหารายวัน 19:00
 *  - DIGEST_LINE_ENABLED        สรุปปัญหารายวันทาง LINE
 *  - URGENT_LINE_ENABLED        LINE ถึงหัวหน้าทันทีเมื่อแจ้ง "เครื่องหยุด"
 * การแจ้งในกระดิ่งของเว็บทำงานเสมอ (ไม่ส่งออกนอกระบบ)
 */
const on = (name: string) => (process.env[name] || "").trim().toLowerCase() === "true";

export const notifyFlags = {
  digestEmail: () => on("DIGEST_EMAIL_ENABLED"),
  digestLine: () => on("DIGEST_LINE_ENABLED"),
  urgentLine: () => on("URGENT_LINE_ENABLED"),
};
