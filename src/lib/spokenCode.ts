import { projectCodeKey } from "@/utils/projectCode";

/**
 * Voice typing in LINE turns "26M004" into Thai words, e.g. "สองหกเอ็ม 004 ...".
 * These maps convert Thai digit words and English letter names back to characters.
 */
const DIGITS: Record<string, string> = {
  ศูนย์: "0", หนึ่ง: "1", สอง: "2", สาม: "3", สี่: "4", ห้า: "5", หก: "6", เจ็ด: "7", แปด: "8", เก้า: "9",
};
const LETTERS: Record<string, string> = {
  ดับเบิลยู: "W", ดับบลิว: "W", เอ็กซ์: "X", เอ็กซ: "X", เอ็ม: "M", เอ็น: "N", เอฟ: "F", เอช: "H", เอส: "S", เอล: "L",
  แอล: "L", อาร์: "R", คิว: "Q", แซด: "Z", ซี: "C", ดี: "D", อี: "E", จี: "G", ไอ: "I", เจ: "J", เค: "K",
  โอ: "O", พี: "P", ที: "T", ยู: "U", วี: "V", วาย: "Y", บี: "B", เอ: "A",
};
const WORDS = Object.entries({ ...DIGITS, ...LETTERS }).sort((a, b) => b[0].length - a[0].length);

/**
 * All code candidates read from the start of the text, shortest to longest,
 * with the index where the rest of the message begins.
 */
export function spokenCodeCandidates(text: string): { code: string; rest: number }[] {
  const out: { code: string; rest: number }[] = [];
  let code = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[A-Za-z0-9-]/.test(ch)) {
      code += ch.toUpperCase();
      i++;
    } else {
      const hit = WORDS.find(([w]) => text.startsWith(w, i));
      if (!hit) break;
      code += hit[1];
      i += hit[0].length;
    }
    if (code.replace(/-/g, "").length >= 3) out.push({ code, rest: i });
    if (code.length > 20) break;
  }
  return out;
}

/**
 * Finds a project whose code was spoken/typed at the start of the message.
 * The longest candidate that matches a project wins; the rest is the issue text.
 */
export function matchSpokenProjectCode<T extends { project_code: string }>(
  projects: T[],
  text: string
): { project: T; description: string } | null {
  const byKey = new Map(projects.map((p) => [projectCodeKey(p.project_code), p]));
  const candidates = spokenCodeCandidates(text.trim());
  for (let k = candidates.length - 1; k >= 0; k--) {
    const project = byKey.get(projectCodeKey(candidates[k].code));
    if (project) {
      const description = text.trim().slice(candidates[k].rest).replace(/^[\s:\-–]+/, "").trim();
      return { project, description };
    }
  }
  return null;
}
