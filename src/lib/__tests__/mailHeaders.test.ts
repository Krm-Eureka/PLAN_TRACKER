import { describe, expect, it } from "vitest";
import { validateHeaderFields } from "@/lib/mailHeaders";

describe("validateHeaderFields", () => {
  it("accepts normal reply headers and file names", () => {
    expect(
      validateHeaderFields({ to: "a@co.th", inReplyTo: "<abc@mail.gmail.com>", references: "<a@x> <b@y>", pdfFilename: "26M001 Timeline.pdf" })
    ).toBeNull();
  });

  it("rejects CR/LF header injection (e.g. adding Bcc outside allowed domains)", () => {
    expect(validateHeaderFields({ inReplyTo: "<a@x>\r\nBcc: spy@evil.com" })).toBe("Invalid inReplyTo");
    expect(validateHeaderFields({ references: "<a@x>\nBcc: spy@evil.com" })).toBe("Invalid references");
    expect(validateHeaderFields({ pdfFilename: "x.pdf\r\nBcc: spy@evil.com" })).toBe("Invalid pdfFilename");
  });

  it("rejects quotes and slashes in the attachment name", () => {
    expect(validateHeaderFields({ pdfFilename: 'a".pdf' })).toBe("Invalid pdfFilename");
    expect(validateHeaderFields({ pdfFilename: "../x.pdf" })).toBe("Invalid pdfFilename");
  });
});
