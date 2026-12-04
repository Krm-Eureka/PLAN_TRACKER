"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { checkOrgOps, diffOrgStates, TEMP_ID_PREFIX, type OrgOp, type OrgState } from "@/utils/orgChanges";

/**
 * Draft ของการแก้ผังองค์กร: เก็บรายการ op ไว้ฝั่งหน้าเว็บจนกว่าจะกดบันทึก
 *  - state / issues / changes คำนวณจาก base + ops ทุกครั้ง (pure — กติกาเดียวกับ server)
 *  - undo = ถอย op ล่าสุด, reset = ทิ้งทั้งหมด
 *  - เติม expected_updated_at ให้อัตโนมัติจากข้อมูลตอนเปิด (server ใช้กันเขียนทับ)
 */
export function useOrgDraft(base: OrgState) {
  const [ops, setOps] = useState<OrgOp[]>([]);
  const seq = useRef(0);

  const { state, issues } = useMemo(() => checkOrgOps(base, ops), [base, ops]);
  const changes = useMemo(() => diffOrgStates(base, state), [base, state]);

  const stamp = useCallback(
    (op: OrgOp): OrgOp => {
      if (op.op === "create_node" || op.op === "set_layout") return op;
      if (op.op === "move_person" || op.op === "set_rank" || op.op === "set_supervisor") {
        return { ...op, expected_updated_at: base.people.find((p) => p.id === op.user_id)?.updated_at ?? null };
      }
      return { ...op, expected_updated_at: base.nodes.find((n) => n.department_id === op.department_id)?.updated_at ?? null };
    },
    [base]
  );

  const push = useCallback((...next: OrgOp[]) => setOps((prev) => [...prev, ...next.map(stamp)]), [stamp]);
  const undo = useCallback(() => setOps((prev) => prev.slice(0, -1)), []);
  const reset = useCallback(() => setOps([]), []);

  /** รหัสชั่วคราวของหน่วยใหม่ */
  const newTempId = useCallback(() => {
    seq.current += 1;
    return `${TEMP_ID_PREFIX}${Date.now().toString(36)}-${seq.current}`;
  }, []);

  return { ops, state, issues, changes, push, undo, reset, newTempId, dirty: ops.length > 0 };
}
