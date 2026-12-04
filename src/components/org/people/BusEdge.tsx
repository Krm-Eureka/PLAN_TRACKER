"use client";

import { BaseEdge, type Edge, type EdgeProps } from "@xyflow/react";
import { busPath } from "@/utils/orgPeopleLayout";

export type BusFlowEdge = Edge<{ busX: number }, "bus">;

/**
 * เส้นแกนซ้าย (bus line): จากกลางล่างของหัวหน้า → เส้นแนวตั้งร่วม → แตกแขนงเข้าด้านซ้ายของการ์ด Member
 * ทุก Member ของหัวหน้าคนเดียวกันใช้ busX เดียวกัน จึงเห็นเป็นเส้นเดียว (ไม่มีเส้น Member → Member)
 */
export function BusEdge({ id, sourceX, sourceY, targetX, targetY, data, style, markerEnd }: EdgeProps<BusFlowEdge>) {
  const busX = data?.busX ?? sourceX;
  return <BaseEdge id={id} path={busPath(sourceX, sourceY, busX, targetX, targetY)} style={style} markerEnd={markerEnd} />;
}
