/** escape อักขระ HTML (ใช้ก่อนแปลงข้อความผู้ใช้เป็น HTML เช่น เนื้ออีเมล) */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** ข้อความหลายบรรทัด → HTML (escape ก่อน แล้วค่อยแปลงขึ้นบรรทัดใหม่เป็น <br/>) */
export function textToHtml(s: string): string {
  return escapeHtml(s).replace(/\r?\n/g, "<br/>");
}
