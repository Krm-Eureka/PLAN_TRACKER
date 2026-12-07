import { describe, expect, it } from "vitest";
import { buildMimeMessage, encodeMimeHeader, normalizePdfBase64, sanitizePdfFilename } from "@/utils/mime";
import { escapeHtml, textToHtml } from "@/utils/html";

const PDF_B64 = Buffer.from("%PDF-1.4\n" + "x".repeat(200)).toString("base64");
const B = { mixed: "MIX", alt: "ALT" };

describe("encodeMimeHeader (RFC 2047)", () => {
  it("plain ASCII is sent as is", () => {
    expect(encodeMimeHeader("Weekly update 26M030")).toBe("Weekly update 26M030");
  });

  it("Thai text becomes UTF-8 B encoded-words that decode back", () => {
    const v = "อัปเดตโปรเจกต์ประจำสัปดาห์ ".repeat(3);
    const out = encodeMimeHeader(v);
    const words = out.split(" ");
    for (const w of words) {
      expect(w).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
      expect(w.length).toBeLessThanOrEqual(75);
    }
    const decoded = words.map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8")).join("");
    expect(decoded).toBe(v);
  });

  it("CR/LF cannot inject a header", () => {
    const out = encodeMimeHeader("Hi\r\nBcc: evil@x.com");
    expect(out).not.toMatch(/[\r\n]/);
  });
});

describe("normalizePdfBase64", () => {
  it("accepts a PDF, strips the data URI prefix and whitespace", () => {
    const wrapped = `data:application/pdf;base64,${PDF_B64.slice(0, 20)}\n ${PDF_B64.slice(20)}`;
    expect(normalizePdfBase64(wrapped)).toBe(PDF_B64);
  });

  it.each([
    ["empty", ""],
    ["null", null],
    ["not base64", "%%%not-base64%%%"],
    ["bad length", PDF_B64.slice(0, -1)],
    ["base64 that is not a PDF", Buffer.from("<html>hello</html>").toString("base64")],
  ])("rejects %s", (_label, v) => {
    expect(normalizePdfBase64(v as string | null)).toBeNull();
  });
});

describe("sanitizePdfFilename", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd", "passwd.pdf"],
    ["C:\\Users\\me\\Weekly.PDF", "Weekly.PDF"],
    ['a";b\r\nc.pdf', "abc.pdf"],
    ["...hidden", "hidden.pdf"],
    ["", "report.pdf"],
    [null, "report.pdf"],
    ["รายงานประจำสัปดาห์", "รายงานประจำสัปดาห์.pdf"],
  ])("%j → %j", (input, expected) => {
    expect(sanitizePdfFilename(input as string | null)).toBe(expected);
  });

  it("caps the length and keeps .pdf", () => {
    const out = sanitizePdfFilename("a".repeat(500));
    expect(out.length).toBeLessThanOrEqual(120);
    expect(out.endsWith(".pdf")).toBe(true);
  });
});

describe("buildMimeMessage", () => {
  const base = { to: "a@co.th", subject: "สรุปงาน", htmlBody: "<p>Hi</p>" };

  it("no attachment → multipart/alternative only", () => {
    const m = buildMimeMessage(base, B);
    expect(m).not.toContain("multipart/mixed");
    expect(m).toContain('multipart/alternative; boundary="ALT"');
    expect(m).toMatch(/^Subject: =\?UTF-8\?B\?/m);
  });

  it("PDF without a filename → no multipart/mixed", () => {
    expect(buildMimeMessage({ ...base, pdfBase64: PDF_B64 }, B)).not.toContain("multipart/mixed");
  });

  it("invalid PDF with a filename → no attachment", () => {
    const m = buildMimeMessage({ ...base, pdfBase64: "bm90IGEgcGRm", pdfFilename: "x.pdf" }, B);
    expect(m).not.toContain("multipart/mixed");
    expect(m).not.toContain("application/pdf");
  });

  it("PDF + filename → multipart/mixed with a safe filename and 76-char base64 lines", () => {
    const m = buildMimeMessage({ ...base, pdfBase64: PDF_B64, pdfFilename: "../รายงาน.pdf" }, B);
    expect(m).toContain('multipart/mixed; boundary="MIX"');
    expect(m).toContain("filename*=UTF-8''" + encodeURIComponent("รายงาน.pdf"));
    expect(m).not.toContain("../");
    const body = m.split("Content-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--MIX--")[0];
    for (const line of body.split("\r\n").filter(Boolean)) expect(line.length).toBeLessThanOrEqual(76);
    expect(body.replace(/\r\n/g, "")).toBe(PDF_B64);
    expect(m.trimEnd().endsWith("--MIX--")).toBe(true);
  });

  it("reply headers carry the thread", () => {
    const m = buildMimeMessage({ ...base, inReplyTo: "<m2@x>", references: "<m1@x>" }, B);
    expect(m).toContain("In-Reply-To: <m2@x>");
    expect(m).toContain("References: <m1@x> <m2@x>");
  });
});

describe("textToHtml", () => {
  it("escapes HTML before turning newlines into <br/>", () => {
    expect(textToHtml('<script>alert("x")</script>\r\nline 2\nA & B')).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br/>line 2<br/>A &amp; B"
    );
  });

  it("escapeHtml covers quotes", () => {
    expect(escapeHtml(`'"`)).toBe("&#39;&quot;");
  });
});
