/**
 * เครื่องหมายช่องบังคับ (* สีแดง) — วางท้ายข้อความ label
 * ซ่อนจากโปรแกรมอ่านหน้าจอเพื่อไม่ให้ชื่อ label เปลี่ยน (ปุ่มบันทึกถูกปิด + RequiredHint บอกแทน)
 */
export function RequiredMark() {
  return (
    <span aria-hidden="true" title="Required" className="ml-0.5 text-red-500">
      *
    </span>
  );
}

/** ข้อความข้างปุ่มบันทึกตอนยังกรอกช่องบังคับไม่ครบ (ปุ่มบันทึกถูกปิดอยู่) */
export function RequiredHint({ show, className = "" }: { show: boolean; className?: string }) {
  if (!show) return null;
  return (
    <p className={`text-xs text-slate-500 ${className}`} role="status" data-testid="required-hint">
      Fill in the fields marked <span className="text-red-500">*</span> to continue
    </p>
  );
}
