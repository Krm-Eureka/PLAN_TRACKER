"use client";

import { useState } from "react";
import { getNodesBounds, getViewportForBounds, useReactFlow } from "@xyflow/react";
import { Download } from "lucide-react";
import { showToast } from "@/utils/toast";

/** ขอบรอบผังในไฟล์ export (px) และขนาดภาพสูงสุด กันไฟล์ใหญ่เกินจนเบราว์เซอร์ค้าง */
const PAD = 60;
const MAX_SIDE = 8000;

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/**
 * Export ทั้งผัง (ไม่ใช่แค่ส่วนที่เห็นบนจอ) เป็น PNG หรือ PDF — ทำในเบราว์เซอร์ทั้งหมด
 * วิธีเดียวกับตัวอย่างของ React Flow: ถ่ายภาพ .react-flow__viewport ด้วย transform ที่ครอบทุกกล่อง
 */
export function OrgExportButtons() {
  const { getNodes } = useReactFlow();
  const [busy, setBusy] = useState<"" | "png" | "pdf">("");

  const render = async () => {
    const { toPng } = await import("html-to-image");
    const nodes = getNodes();
    const bounds = getNodesBounds(nodes);
    const scale = Math.min(1, MAX_SIDE / Math.max(bounds.width + PAD * 2, bounds.height + PAD * 2));
    const width = Math.ceil((bounds.width + PAD * 2) * scale);
    const height = Math.ceil((bounds.height + PAD * 2) * scale);
    const vp = getViewportForBounds(bounds, width, height, 0.05, 2, `${PAD * scale}px`);
    const el = document.querySelector<HTMLElement>(".react-flow__viewport");
    if (!el) throw new Error("Chart is not ready");
    const dataUrl = await toPng(el, {
      backgroundColor: "#ffffff",
      width,
      height,
      pixelRatio: 2,
      style: { width: `${width}px`, height: `${height}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
    });
    return { dataUrl, width, height };
  };

  const run = async (kind: "png" | "pdf") => {
    if (busy) return;
    setBusy(kind);
    try {
      const img = await render();
      if (kind === "png") {
        const a = document.createElement("a");
        a.href = img.dataUrl;
        a.download = `org-chart-${today()}.png`;
        a.click();
      } else {
        const { jsPDF } = await import("jspdf");
        const large = Math.max(img.width, img.height) > 2400;
        const pdf = new jsPDF({ orientation: img.width >= img.height ? "landscape" : "portrait", unit: "mm", format: large ? "a3" : "a4" });
        const pw = pdf.internal.pageSize.getWidth();
        const ph = pdf.internal.pageSize.getHeight();
        const margin = 10;
        const titleH = 8;
        pdf.setFontSize(12);
        pdf.text(`Org chart · ${today()}`, margin, margin + 4);
        const fit = Math.min((pw - margin * 2) / img.width, (ph - margin * 2 - titleH) / img.height);
        const w = img.width * fit;
        const h = img.height * fit;
        pdf.addImage(img.dataUrl, "PNG", (pw - w) / 2, margin + titleH, w, h);
        pdf.save(`org-chart-${today()}.pdf`);
      }
    } catch (e) {
      console.error("Org chart export failed:", e);
      showToast.error("Export failed", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy("");
    }
  };

  const cls =
    "inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50";
  return (
    <div className="flex gap-1.5">
      <button type="button" className={cls} onClick={() => run("png")} disabled={!!busy}>
        <Download className="h-3.5 w-3.5" /> {busy === "png" ? "Exporting…" : "PNG"}
      </button>
      <button type="button" className={cls} onClick={() => run("pdf")} disabled={!!busy}>
        <Download className="h-3.5 w-3.5" /> {busy === "pdf" ? "Exporting…" : "PDF"}
      </button>
    </div>
  );
}
