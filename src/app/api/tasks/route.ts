import { audit } from "@/lib/logger";
import { safeErrorMessage } from "@/lib/apiError";
import { serializeTask } from "@/lib/serialize";
import { parseJson, taskCreatePayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, filterByDepartment, canEditProject, getRolePermissions } from "@/lib/permissions";
import { pageMeta, parsePaging } from "@/lib/paging";
import { v7 as uuidv7 } from "uuid";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getAutoAdjustedPercent } from "@/utils/status";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";


import { sanitizeCustomData } from "@/constants/taskTypes";
import type { Prisma } from "@prisma/client";
export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const url = new URL(req.url);
    const search = (url.searchParams.get("search") || "").trim();
    const projectId = url.searchParams.get("project_id") || "";
    // ดึงตามโปรเจกต์ → ส่งทั้งโปรเจกต์ (สูงสุด 1000); ดึงรวม → หน้าละ 200
    const paging = parsePaging(url.searchParams, { defaultLimit: projectId ? 1000 : 200, maxLimit: 1000 });

    // Build where clause for Prisma
    let whereClause: any = {};
    if (projectId) {
      const matchingProject = await prisma.project.findFirst({
        where: { OR: [{ id: projectId }, { project_code: projectId }] }
      });

      const possibleIds = new Set<string>();
      possibleIds.add(projectId);
      if (matchingProject) {
        if (matchingProject.id) possibleIds.add(matchingProject.id);
        if (matchingProject.project_code) possibleIds.add(matchingProject.project_code);
      }

      whereClause.project_id = { in: Array.from(possibleIds) };
    }
    
    if (search) {
      whereClause.OR = [
        { task_name: { contains: search, mode: "insensitive" as const } },
        { assignee_name: { contains: search, mode: "insensitive" as const } },
      ];
    }

    // เห็นทั้งองค์กร → แบ่งหน้าในฐานข้อมูลได้เลย; ไม่งั้นต้องกรองตามแผนกก่อนแล้วค่อยตัดหน้า
    const globalView = (await getRolePermissions(ctx)).viewScope === "GLOBAL";
    const orderBy = [{ created_at: "desc" as const }, { id: "desc" as const }];
    const [dbTotal, tasks] = await Promise.all([
      globalView ? prisma.task.count({ where: whereClause }) : Promise.resolve(0),
      prisma.task.findMany({
        where: whereClause,
        orderBy,
        ...(globalView ? { skip: paging.skip, take: paging.limit } : {}),
      }),
    ]);

    // Compute is_delay dynamically
    const enriched = tasks.map((t) => {
      let isDelay = t.is_delay;
      if (!isDelay && t.due_date && t.update_date) {
        const due = new Date(t.due_date); due.setHours(0, 0, 0, 0);
        const end = new Date(t.update_date); end.setHours(0, 0, 0, 0);
        isDelay = end > due;
      }
      return {
        ...t,
        is_delay: isDelay,
      };
    });

    // Filter by department based on permissions
    let total = dbTotal;
    let paginated = enriched;
    if (!globalView) {
      const filtered = await filterByDepartment(ctx, enriched, (t) => t.assignee_id || "");
      total = filtered.length;
      paginated = filtered.slice(paging.skip, paging.skip + paging.limit);
    }

    return NextResponse.json({
      status: "success",
      data: paginated.map((t) => serializeTask(t as Record<string, unknown>)),
      meta: pageMeta(total, paging),
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("GET /api/tasks error:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to fetch tasks") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, taskCreatePayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const { project_id, task_name, description, assignee_id, start_date, due_date, status, priority, parent_task_id, percent_complete, custom_data } = body;

    if (!task_name) {
      return NextResponse.json({ status: "error", message: "Task name is required" }, { status: 400 });
    }

    // Verify project access
    if (project_id) {
      const project = await prisma.project.findFirst({
        where: { OR: [{ id: project_id }, { project_code: project_id }] }
      });

      if (!project) {
        return NextResponse.json({ status: "error", message: "Project not found" }, { status: 404 });
      }

      if (!(await canEditProject(ctx, project))) {
        return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to add tasks to this project." }, { status: 403 });
      }
    }

    // Process assignee_id
    const assigneeIdsArray = Array.isArray(assignee_id) ? assignee_id : (assignee_id ? [assignee_id] : []);
    const assigneeIdString = assigneeIdsArray.join(", ");

    // Resolve assignee_names from Users DB
    let assigneeNameString = "";
    let assigneeEmailString = "";
    if (assigneeIdsArray.length > 0) {
      const users = await prisma.user.findMany({
        where: { id: { in: assigneeIdsArray } }
      });
      const names = assigneeIdsArray.map(id => {
        const found = users.find((u) => u.id === id);
        return found?.name_en || found?.name_th || id;
      });
      const emails = assigneeIdsArray.map(id => {
        const found = users.find((u) => u.id === id);
        return found?.email || "";
      });
      assigneeNameString = names.join(", ");
      assigneeEmailString = emails.join(", ");
    }

    const newTaskId = uuidv7();
    let newTaskOrder = "";

    try {
      const projectTasks = await prisma.task.findMany({
        where: { project_id: project_id }
      });

      if (parent_task_id) {
        const parent = projectTasks.find((t) => t.id === parent_task_id);
        const siblings = projectTasks.filter((t) => t.parent_task_id === parent_task_id);
        const parentOrder = parent?.task_order || "";
        newTaskOrder = parentOrder ? `${parentOrder}.${siblings.length + 1}` : `${siblings.length + 1}`;
      } else {
        const rootTasks = projectTasks.filter((t) => !t.parent_task_id);
        newTaskOrder = `${rootTasks.length + 1}`;
      }
    } catch (e) {
      console.warn("Failed to calculate task order", e);
    }

    let finalPercent = percent_complete !== undefined ? String(percent_complete) : "";
    if (!finalPercent) {
      finalPercent = String(getAutoAdjustedPercent("To Do", status || "To Do", 0));
    }

      let safeParentId = parent_task_id;
      if (!safeParentId || safeParentId === "" || safeParentId === "null" || safeParentId === "undefined") {
        safeParentId = null;
      }

      let safeProjectId = project_id;
      if (!safeProjectId || safeProjectId === "null" || safeProjectId === "undefined") {
        safeProjectId = ""; // This will likely fail constraint anyway if empty, but let's avoid "null" string
      }

      const newTask = await prisma.task.create({
        data: {
          id: newTaskId,
          project_id: safeProjectId,
          task_name: task_name || "",
          description: description || "",
          assignee_id: assigneeIdString,
          assignee_name: assigneeNameString,
          start_date: start_date || "",
          due_date: due_date || "",
          update_date: "",
          is_delay: false,
          status: status || "To Do",
          priority: priority || "Medium",
          task_order: newTaskOrder,
          percent_complete: finalPercent,
          parent_task_id: safeParentId,
          custom_data: sanitizeCustomData(custom_data) as Prisma.InputJsonValue,
        }
      });

    // --- NOTIFICATION LOGIC ---
    if (assigneeIdsArray.length > 0) {
      try {
        const notificationData = assigneeIdsArray
          .filter(uid => uid !== ctx?.id) // Don't notify self
          .map(uid => ({
            id: uuidv7(),
            user_id: uid,
            title: `New Task Assignment: ${task_name}`,
            message: `You have been assigned to a new task: ${task_name}`,
            link: `/projects/${encodeURIComponent(project_id || "")}`,
            is_read: false
          }));

        if (notificationData.length > 0) {
          await prisma.notification.createMany({
            data: notificationData
          });
        }
      } catch (e) {
        console.error("Failed to send assignment notifications on task creation:", e);
      }
    }

    if (ctx) {
      await audit(ctx, {
        action: "CREATE TASK",
        entity_type: "task",
        entity_id: newTaskId,
        project_id: project_id || "",
        label: task_name || "Unknown Task",
        details: { status: status || "To Do", start_date, due_date, assignees: assigneeIdsArray.length },
      });
    }

    // task ใหม่เปลี่ยน % ของโปรเจกต์ (เช่น โปรเจกต์ที่ Done แล้วได้งานเพิ่ม)
    if (safeProjectId) {
      await updateProjectAndParentTasks(safeProjectId);
    }

    revalidatePath("/", "layout");

    return NextResponse.json({ status: "success", message: "Task created successfully", data: { id: newTaskId } });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("POST /api/tasks error:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to create task") },
      { status: 500 }
    );
  }
}
