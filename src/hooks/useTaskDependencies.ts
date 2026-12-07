"use client";

import { useCallback, useEffect, useState } from "react";
import { getProjectDependencies } from "@/services/api";
import type { DependencyConflictDto, TaskDependencyDto } from "@/constants/taskDependencies";

/** dependency + จุดขัดกันของโปรเจกต์ (โหลดใหม่ด้วย reload หลังแก้) */
export function useTaskDependencies(projectKey: string | null | undefined) {
  const [dependencies, setDependencies] = useState<TaskDependencyDto[]>([]);
  const [conflicts, setConflicts] = useState<DependencyConflictDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!projectKey) return;
    let alive = true;
    setLoading(true);
    setError("");
    getProjectDependencies(projectKey)
      .then((d) => {
        if (!alive) return;
        setDependencies(d.dependencies);
        setConflicts(d.conflicts);
      })
      .catch(() => alive && setError("Could not load task links"))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [projectKey, version]);

  return { dependencies, conflicts, loading, error, reload };
}
