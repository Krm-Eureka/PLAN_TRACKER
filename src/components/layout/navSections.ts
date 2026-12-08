/**
 * โครงเมนู Sidebar แบบแบ่งหมวด (pure — ทดสอบได้โดยไม่ต้อง render)
 */
export type NavPermission = "reports";

export interface NavItem<I = unknown> {
  name: string;
  href: string;
  icon: I;
  /** ต้องมีสิทธิ์นี้ถึงจะเห็น (เช่น reports = canViewReports) */
  requires?: NavPermission;
}

export interface NavSection<I = unknown> {
  title: string;
  items: NavItem<I>[];
}

/** ตัดเมนูที่ไม่มีสิทธิ์ออก และไม่แสดงหมวดที่ว่าง */
export function visibleNavSections<I>(
  sections: readonly NavSection<I>[],
  perms: Partial<Record<NavPermission, boolean>>
): NavSection<I>[] {
  return sections
    .map((sec) => ({ ...sec, items: sec.items.filter((it) => !it.requires || perms[it.requires] === true) }))
    .filter((sec) => sec.items.length > 0);
}

/**
 * เมนูที่ active: เลือก href ที่ตรงที่สุด (ยาวที่สุด) ที่ pathname เท่ากับ หรือขึ้นต้นด้วย `${href}/`
 * "/" ตรงเฉพาะหน้าแรก
 */
export function activeNavHref(pathname: string, hrefs: readonly string[]): string {
  let best = "";
  for (const href of hrefs) {
    const match = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
    if (match && href.length > best.length) best = href;
  }
  return best;
}
