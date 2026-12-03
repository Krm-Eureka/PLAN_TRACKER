"use client"

import { isAdminRole } from "@/lib/roles";
import React, { useState } from 'react'
import { api as axios } from '@/lib/axios';
import { showToast } from '@/utils'
import { X, FolderPlus } from 'lucide-react'
import { UserData } from '@/interfaces';
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { Button } from '@/components/ui/button'
import { useSession } from 'next-auth/react'
import { useEffect } from 'react'

import { formatDateYYYYMMDD } from '@/utils/date'
import { DateInput } from "@/components/ui/DateInput";
import { ProjectCodeInput } from "@/components/projects/ProjectCodeInput";
import { TemplatePicker } from "@/components/templates/TemplatePicker";
import { useProjectTemplates } from "@/hooks/useProjectTemplates";
import { CustomerPicker } from "@/components/projects/CustomerPicker";
import { ManagerMultiSelect } from "@/components/projects/ManagerMultiSelect";
import { RequiredMark, RequiredHint } from "@/components/ui/RequiredMark";
import { hasBlank, isBlank } from "@/utils/required";

interface AddProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  users: UserData[];
  departments?: { id: string, name: string }[];
}

export function AddProjectModal({ isOpen, onClose, onSaved, users, departments = [] }: AddProjectModalProps) {
  useEscapeToClose(isOpen, onClose);
  const { data: session } = useSession();
  const currentUserRole = session?.role_system?.toLowerCase() || '';
  const currentUserPos = session?.position?.toLowerCase() || '';
  const isSuperUser = isAdminRole(currentUserRole) || currentUserPos.includes('md') || currentUserRole.includes('md');

  const [formData, setFormData] = useState({
    project_code: '',
    project_name: '',
    description: '',
    manager_id: '',
    manager_ids: [] as string[],
    customer_id: '',
    client_name: '',
    start_date: formatDateYYYYMMDD(new Date()),
    end_date: formatDateYYYYMMDD(new Date(Date.now() + 30 * 86400000)), // Default 1 month
    status: 'Planning',
    priority: 'Medium',
    department: '',
    project_email_update: '',
    color: '#10b981'
  })

  const [isSubmitting, setIsSubmitting] = useState(false)
  // เทมเพลต (ไม่บังคับ): สร้างงานให้พร้อมโปรเจกต์ โดยนับวันจาก Start Date
  const [templateId, setTemplateId] = useState('')
  const { templates } = useProjectTemplates(isOpen)
  const chosenTemplate = templates?.find((t) => t.id === templateId) ?? null

  useEffect(() => {
    if (isOpen) {
      let defaultDept = '';
      const myDeptName = session?.department || '';
      if (myDeptName && departments.length > 0) {
        const match = departments.find(d => d.name === myDeptName || d.id === myDeptName);
        if (match) {
          defaultDept = match.id;
        } else {
          defaultDept = myDeptName;
        }
      }

      setFormData({
        project_code: '',
        project_name: '',
        description: '',
        manager_id: '',
        manager_ids: session?.id ? [session.id as string] : [],
        customer_id: '',
        client_name: '',
        start_date: formatDateYYYYMMDD(new Date()),
        end_date: formatDateYYYYMMDD(new Date(Date.now() + 30 * 86400000)),
        status: 'Planning',
        priority: 'Medium',
        department: defaultDept,
        project_email_update: '',
        color: '#10b981'
      });
    }
  }, [isOpen, session, departments]);

  if (!isOpen) return null;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value })
  }

  // ช่องบังคับ: รหัส + ชื่อ; วันเริ่มบังคับเมื่อเลือกเทมเพลต
  const missing = hasBlank(formData.project_code, formData.project_name) || (!!templateId && isBlank(formData.start_date))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.project_code || !formData.project_name) {
      showToast.error("Missing fields", "Enter the project code (year + type + number) and the project name")
      return
    }

    try {
      setIsSubmitting(true)

      if (templateId && !formData.start_date) {
        showToast.error("Start date needed", "Tasks from a template are scheduled from the project's start date")
        return
      }
      const res = await axios.post('/api/projects', { ...formData, ...(templateId ? { template_id: templateId } : {}) })

      if (res.data.status === 'success') {
        showToast.success("Project Created", chosenTemplate ? `Created with ${chosenTemplate.task_count} tasks from “${chosenTemplate.name}”.` : "New project has been added successfully.")
        setTemplateId('')
        // ฟอร์มถูกรีเซ็ตทุกครั้งที่เปิดใหม่
        onSaved()
        onClose()
      } else {
        throw new Error(res.data.message)
      }
    } catch (error: any) {
      console.error(error)
      const msg = error.response?.data?.message || error.message || "Failed to create project"
      showToast.error("Error", msg)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col animate-in zoom-in-95 duration-200">

        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-100 bg-slate-50/50">
          <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
            <FolderPlus className="w-5 h-5 text-emerald-600" />
            Create New Project
          </h3>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-full hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto flex-1 space-y-5">

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Project code <RequiredMark /> <span className="text-xs font-normal text-slate-400">year + type + number, e.g. 26M030</span></label>
              <ProjectCodeInput
                value={formData.project_code}
                onChange={(code) => setFormData((f) => ({ ...f, project_code: code }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Project name <RequiredMark /></label>
              <input
                name="project_name"
                type="text"
                required
                value={formData.project_name}
                onChange={handleChange}
                placeholder="e.g. Website Redesign"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Customer</label>
              <CustomerPicker
                customerId={formData.customer_id}
                onChange={(c) =>
                  setFormData((f) => ({ ...f, customer_id: c?.id || '', client_name: c?.display_name || '' }))
                }
              />
            </div>
            
            {/* Departments Multi-select Checkboxes */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Departments <span className="text-xs font-normal text-slate-400">choose one or more · these departments can see project details</span></label>
              <div className="p-3 border border-slate-200 rounded-lg bg-slate-50 max-h-44 overflow-y-auto">
                <div className="flex flex-wrap gap-2">
                  {departments.length > 0 ? departments.map(dept => {
                    // Check if either id or name is selected (for backward compatibility if data has names)
                    const deptKeys = [dept.id, dept.name, (dept as { department_id?: string }).department_id].filter(Boolean).map(k => String(k).toLowerCase());
                    const isSelected = formData.department.split(',').map(d => d.trim().toLowerCase()).some(d => deptKeys.includes(d));
                    return (
                      <label key={dept.id} className={`cursor-pointer flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${isSelected ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'}`}>
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={isSelected}
                          onChange={(e) => {
                            const current = formData.department.split(',').map(d => d.trim()).filter(Boolean);
                            if (e.target.checked) {
                              setFormData({ ...formData, department: [...current, dept.id].join(', ') });
                            } else {
                              setFormData({ ...formData, department: current.filter(d => !deptKeys.includes(d.toLowerCase())).join(', ') });
                            }
                          }}
                        />
                        {dept.name}
                      </label>
                    );
                  }) : (
                    <span className="text-xs text-slate-400">No departments found in sheet.</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Responsible</label>
            <ManagerMultiSelect
              users={users}
              value={formData.manager_ids}
              onChange={(ids) => setFormData((f) => ({ ...f, manager_ids: ids }))}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Start Date{templateId && <RequiredMark />}</label>
              <DateInput
                name="start_date"
                value={formData.start_date}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Target End Date</label>
              <DateInput
                name="end_date"
                value={formData.end_date}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
              />
            </div>
          </div>

          {templates && templates.length > 0 && (
            <div>
              <label htmlFor="project-template" className="block text-sm font-medium text-slate-700 mb-1">Template</label>
              <TemplatePicker
                id="project-template"
                templates={templates}
                value={templateId}
                onChange={setTemplateId}
                projectCode={formData.project_code}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white"
              />
              {chosenTemplate && (
                <p className="mt-1 text-xs text-slate-500">
                  {chosenTemplate.task_count} tasks will be added, scheduled from the start date. Assign people after the project is created.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white"
              >
                <option value="Planning">Planning</option>
                <option value="In Progress">In Progress</option>
                <option value="On Hold">On Hold</option>
                <option value="Done">Done</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Priority</label>
              <select
                name="priority"
                value={formData.priority}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white"
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Email Search Topic <span className="text-xs text-slate-400 font-normal">(Optional)</span></label>
            <input
              name="project_email_update"
              type="text"
              value={formData.project_email_update}
              onChange={handleChange}
              placeholder="e.g. PRJ-001 or Project Updates"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
            />
            <p className="text-xs text-slate-500 mt-1">
              If left blank, the system will use the Project Code to search for email threads.
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <h4 className="text-sm font-semibold text-slate-800 flex items-center gap-2 mb-3">
              Theme & Display
            </h4>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Project Color</label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    name="color"
                    value={formData.color}
                    onChange={handleChange}
                    className="h-10 w-16 cursor-pointer rounded border border-slate-200 bg-white p-1"
                  />
                  <span className="text-xs font-mono bg-slate-50 px-2 py-1 rounded border border-slate-200 text-slate-600">
                    {formData.color.toUpperCase()}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100 mt-6">
            <RequiredHint show={missing} className="mr-auto self-center" />
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || missing} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {isSubmitting ? "Creating..." : "Create Project"}
            </Button>
          </div>
        </form>

      </div>
    </div>
  )
}
