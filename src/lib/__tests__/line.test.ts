import crypto from "crypto";
import { describe, expect, it } from "vitest";
import {
  verifyLineSignature,
  generateLinkCode,
  parseLinkCode,
  parseProjectIssueInput,
  parsePostbackData,
  buildMyTasksCarousel,
  buildProjectQuickReply,
  buildIssueCreatedReply,
  buildLineSessionContext,
  searchIssueProjects,
  buildSuspendedReply,
  buildContactResultReply,
  buildNotLinkedReply,
  buildContactAdminReply,
  buildProjectNotFoundReply,
  buildHelpImageReply,
  looksLikeProjectCode,
  similarProjectCodes,
  splitProjectAndDetails,
  buildProjectSearchResults,
  reportableIssueProjects,
  ISSUE_FLOW_POSTBACKS,
} from "../line";

describe("verifyLineSignature", () => {
  const secret = "test-channel-secret";
  const body = JSON.stringify({ events: [{ type: "message" }] });
  const validSig = crypto
    .createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("base64");

  it("accepts a valid HMAC-SHA256 signature", () => {
    expect(verifyLineSignature(body, validSig, secret)).toBe(true);
  });

  it("rejects tampered body, wrong secret, or missing signature", () => {
    expect(verifyLineSignature(body + " ", validSig, secret)).toBe(false);
    expect(verifyLineSignature(body, validSig, "wrong-secret")).toBe(false);
    expect(verifyLineSignature(body, null, secret)).toBe(false);
    expect(verifyLineSignature(body, "invalid-base64", secret)).toBe(false);
  });
});

describe("LINE message parsers", () => {
  it("generates high-entropy unambiguous 10-character link codes", () => {
    const code1 = generateLinkCode();
    const code2 = generateLinkCode();
    expect(code1).toMatch(/^LINK-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
    expect(code2).toMatch(/^LINK-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
    expect(code1).not.toBe(code2);
    expect(parseLinkCode(code1.toLowerCase())).toBe(code1);
  });

  it("parses LINK codes case-insensitively", () => {
    expect(parseLinkCode("LINK-A9F3K2P8MN")).toBe("LINK-A9F3K2P8MN");
    expect(parseLinkCode("  link-a9f3k2p8mn  ")).toBe("LINK-A9F3K2P8MN");
    expect(parseLinkCode("LINK-123456")).toBe("LINK-123456");
    expect(parseLinkCode("LINK-12345")).toBeNull();
    expect(parseLinkCode("26M018 test")).toBeNull();
  });

  it("parses single-line / voice-keyboard issue text", () => {
    expect(parseProjectIssueInput("26M018 มอเตอร์แกน X เสียงดัง")).toEqual({
      candidateCode: "26M018",
      description: "มอเตอร์แกน X เสียงดัง",
    });
    expect(parseProjectIssueInput("26IN001: แก้สิทธิ์ user")).toEqual({
      candidateCode: "26IN001",
      description: "แก้สิทธิ์ user",
    });
    expect(parseProjectIssueInput("แจ้งปัญหา")).toBeNull();
  });

  it("parses URL-encoded postback payloads", () => {
    expect(
      parsePostbackData("action=task_status&taskId=t-1&status=In%20Progress")
    ).toEqual({
      action: "task_status",
      taskId: "t-1",
      status: "In Progress",
    });
  });
});

describe("LINE message builders", () => {
  it("builds a Flex carousel for My Tasks excluding current status from buttons", () => {
    const msg = buildMyTasksCarousel([
      {
        id: "t-1",
        task_name: "Check PLC wiring",
        status: "In Progress",
        due_date: "2026-12-01",
        percent_complete: "50",
        project: { project_code: "26M018", project_name: "Assembly Line" },
      },
    ]);

    expect(msg.type).toBe("flex");
    if (msg.type === "flex") {
      const bubbles = msg.contents.contents as Array<{
        footer: { contents: Array<{ action: { data: string } }> };
      }>;
      expect(bubbles).toHaveLength(1);
      const datas = bubbles[0].footer.contents.map((b) => b.action.data);
      expect(datas.some((d) => d.includes("status=Done"))).toBe(true);
      expect(datas.some((d) => d.includes("status=In%20Progress"))).toBe(false);
    }
  });

  it("builds empty state text when user has no open tasks", () => {
    const msg = buildMyTasksCarousel([]);
    expect(msg.type).toBe("text");
  });

  it("limits quick reply project choices to LINE max 13 items", () => {
    const manyProjects = Array.from({ length: 20 }, (_, i) => ({
      id: `p-${i}`,
      project_code: `26M0${i}`,
      project_name: `Project ${i}`,
    }));
    const msg = buildProjectQuickReply(manyProjects);
    expect(msg.type).toBe("text");
    expect(msg.quickReply?.items).toHaveLength(13);
  });

  it("builds confirmation Flex for created issue", () => {
    const msg = buildIssueCreatedReply({
      id: "iss-1",
      issue_code: "ISS-261127-ABCD",
      project_code: "26M018",
      project_name: "Test Project",
      reporter_name: "Somchai",
      description: "Sensor loose",
      status: "Open",
      created_at: new Date("2026-11-27T04:00:00Z"),
    });
    expect(msg.type).toBe("flex");
    if (msg.type === "flex") {
      expect(msg.altText).toContain("ISS-261127-ABCD");
    }
  });

  it("maps DB user to SessionContext with admin flag", () => {
    const ctx = buildLineSessionContext({
      id: "u-1",
      email: "admin@eurekaautomation.co.th",
      name_en: "Admin",
      name_th: "แอดมิน",
      department_id: "IT",
      division: "IT",
      role_system: "Super Admin",
    });
    expect(ctx.isAdmin).toBe(true);
    expect(ctx.department).toBe("IT");
  });
});

describe("searchIssueProjects", () => {
  const projects = [
    { id: "1", project_code: "26LA004", project_name: "ASRS for Gravure Printing Cylinders", client_name: "CPPC" },
    { id: "2", project_code: "26LA003", project_name: "Addition PTTOR - AGV Mapping", client_name: "PTTOR" },
    { id: "3", project_code: "26S032", project_name: "Visteon map rebuild", client_name: "VISTEON" },
    { id: "4", project_code: "26LA0041", project_name: "Other", client_name: null },
  ];

  it("ranks exact code first, then code prefix", () => {
    const res = searchIssueProjects(projects, "26la004");
    expect(res.map((p) => p.id)).toEqual(["1", "4"]);
  });

  it("matches name or client, all words required", () => {
    expect(searchIssueProjects(projects, "asrs").map((p) => p.id)).toEqual(["1"]);
    expect(searchIssueProjects(projects, "pttor agv").map((p) => p.id)).toEqual(["2"]);
    expect(searchIssueProjects(projects, "visteon")[0].id).toBe("3");
    expect(searchIssueProjects(projects, "map")).toHaveLength(2);
    expect(searchIssueProjects(projects, "nothing-here")).toEqual([]);
  });

  it("limits result buttons to cancel + 12 and says how many were found", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `p${i}`,
      project_code: `26X${String(i).padStart(3, "0")}`,
      project_name: "Line",
    }));
    const msg = buildProjectSearchResults("26X", many);
    expect(msg.quickReply?.items).toHaveLength(13);
    expect(msg.type === "text" && msg.text).toContain("40");
  });
});

describe("typed project code variants", () => {
  it("parses a code with extra zeros, mixed case and ' - '", () => {
    expect(parseProjectIssueInput("26La0000004  - ทดสอบระบบ")).toEqual({
      candidateCode: "26La0000004",
      description: "ทดสอบระบบ",
    });
  });
});

describe("searchIssueProjects with typed variants", () => {
  it("finds a project when the code has extra zeros or different case", () => {
    const projects = [
      { id: "1", project_code: "26LA004", project_name: "ASRS", client_name: "" },
      { id: "2", project_code: "26LA005", project_name: "AGV", client_name: "" },
    ];
    expect(searchIssueProjects(projects, "26La0000004").map((p) => p.id)).toEqual(["1"]);
  });
});

describe("splitProjectAndDetails", () => {
  const projects = [
    { id: "1", project_code: "26LA004", project_name: "ASRS for Gravure Printing Cylinders", client_name: "CPPC" },
    { id: "2", project_code: "26LA003", project_name: "Addition PTTOR - AGV Mapping", client_name: "PTTOR" },
  ];
  it("uses leading words as the project and the rest as details", () => {
    expect(splitProjectAndDetails(projects, "asrs เทสระบบ")).toEqual({ project: projects[0], description: "เทสระบบ" });
    expect(splitProjectAndDetails(projects, "pttor agv มอเตอร์ไม่หมุน")?.project.id).toBe("2");
  });
  it("returns null when no leading words identify one project", () => {
    expect(splitProjectAndDetails(projects, "เครื่องเสีย")).toBeNull();
  });
});

describe("code not found suggestions", () => {
  const projects = [
    { id: "1", project_code: "26LA004", project_name: "ASRS", client_name: "" },
    { id: "2", project_code: "26LA005", project_name: "AGV", client_name: "" },
    { id: "3", project_code: "26LA001", project_name: "X", client_name: "" },
    { id: "4", project_code: "26M004", project_name: "Y", client_name: "" },
  ];
  it("detects code-like text", () => {
    expect(looksLikeProjectCode("26LA006")).toBe(true);
    expect(looksLikeProjectCode("26-J001")).toBe(true);
    expect(looksLikeProjectCode("asrs")).toBe(false);
  });
  it("suggests same year+type, closest number first", () => {
    expect(similarProjectCodes(projects, "26LA006").map((p) => p.project_code)).toEqual(["26LA005", "26LA004", "26LA001"]);
  });
});

describe("bare code and help image", () => {
  it("not-found reply offers nearby codes as message buttons", () => {
    const msg = buildProjectNotFoundReply("26LA006", [
      { id: "1", project_code: "26LA005", project_name: "AGV", client_name: "" },
    ]);
    expect(msg.type).toBe("text");
    if (msg.type === "text") {
      expect(msg.text).toContain("ไม่พบรหัสโปรเจกต์ 26LA006");
      expect(msg.quickReply?.items[0]).toMatchObject({ action: { type: "message", text: "26LA005" } });
    }
  });
  it("help sends the guide image when the site URL is https", () => {
    const prev = process.env.NEXTAUTH_URL;
    process.env.NEXTAUTH_URL = "https://portal.example.com/";
    const msg = buildHelpImageReply();
    expect(msg).toMatchObject({
      type: "image",
      originalContentUrl: "https://portal.example.com/line/help.jpg",
      previewImageUrl: "https://portal.example.com/line/help-preview.jpg",
    });
    process.env.NEXTAUTH_URL = "http://localhost:3000";
    expect(buildHelpImageReply().type).toBe("text");
    process.env.NEXTAUTH_URL = prev;
  });
});

describe("unlinked LINE account", () => {
  it("shows connect and contact-admin buttons", () => {
    const prev = process.env.NEXTAUTH_URL;
    process.env.NEXTAUTH_URL = "https://portal.example.com";
    const msg = buildNotLinkedReply();
    expect(msg.type).toBe("flex");
    const json = JSON.stringify(msg);
    expect(json).toContain("https://portal.example.com/settings?openExternalBrowser=1");
    expect(json).toContain("action=contact_admin");
    process.env.NEXTAUTH_URL = prev;
  });
  it("contact button asks the person to type their message", () => {
    const msg = buildContactAdminReply();
    expect(msg.type === "text" && msg.text).toContain("พิมพ์ข้อความที่ต้องการแจ้งผู้ดูแลระบบ");
  });
});

describe("suspended and contact replies", () => {
  it("suspended card only offers contacting the admin", () => {
    const json = JSON.stringify(buildSuspendedReply());
    expect(json).toContain("action=contact_admin");
    expect(json).not.toContain("openExternalBrowser");
  });
  it("contact result tells the user what happened", () => {
    const sent = buildContactResultReply("sent");
    const failed = buildContactResultReply("no_admin");
    expect(sent.type === "text" && sent.text).toContain("ส่งข้อความถึงผู้ดูแลระบบแล้ว");
    expect(failed.type === "text" && failed.text).toContain("witsarut@eurekaautomation.co.th");
  });
});

describe("reportableIssueProjects", () => {
  const row = (id: string, code: string | null, status: string) => ({
    id, project_code: code, project_name: id, client_name: null, manager_id: null, status,
  });

  it("lists every active project regardless of who is assigned, done projects last", () => {
    const out = reportableIssueProjects([
      row("done", "26M001", "Done"),
      row("open", "26M002", "In Progress"),
      row("cancel", "26M003", "Cancelled"),
      row("none", "NONE", "In Progress"),
      row("blank", "", "In Progress"),
    ]);
    expect(out.map((p) => p.id)).toEqual(["open", "done"]);
    expect(out[1].isDone).toBe(true);
  });

  it("issue-flow postbacks are the only ones that keep a pending draft", () => {
    expect(ISSUE_FLOW_POSTBACKS.has("pick_issue_project")).toBe(true);
    expect(ISSUE_FLOW_POSTBACKS.has("start_issue")).toBe(true);
    expect(ISSUE_FLOW_POSTBACKS.has("task_status")).toBe(false);
  });
});
