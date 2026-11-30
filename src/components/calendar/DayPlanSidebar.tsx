"use client"

import React, { useState } from 'react'
import { format } from 'date-fns'
import { X, MapPin, Edit2, Trash2, Plus, Clock, Loader2, AlertCircle, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProjectData } from '@/interfaces'
import { api as axios } from '@/lib/axios';
import { showToast } from '@/utils'
import { useSession } from 'next-auth/react'
import { createPortal } from 'react-dom'

interface Plan {
  id: string;
  emp_id: string;
  name: string;
  start_date: string;
  location: string;
  duration_days: string;
  user_id: string;
  project_id?: string;
  start_time?: string;
  end_time?: string;
  companions?: string;
}

interface DayPlanSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: Date | null;
  plans: Plan[];
  projects: ProjectData[];
  onAddNewClick: () => void;
  onEditClick: (plan: Plan) => void;
  onPlanDeleted: () => void;
  users?: { id?: string; name_en?: string; name_th?: string; email?: string, color?: string }[];
}

const PlanDetailText = ({ text }: { text: string }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const maxLength = 100;
  
  if (!text) return null;
  
  if (text.length <= maxLength) {
    return (
      <div className="mt-3 p-3 bg-white rounded-lg border border-slate-100 text-sm text-slate-700 leading-relaxed shadow-sm whitespace-pre-wrap">
        {text}
      </div>
    );
  }

  return (
    <div className="mt-3 p-3 bg-white rounded-lg border border-slate-100 text-sm text-slate-700 leading-relaxed shadow-sm">
      <div className={`whitespace-pre-wrap ${!isExpanded ? 'line-clamp-2' : ''}`}>
        {text}
      </div>
      <button 
        onClick={() => setIsExpanded(!isExpanded)}
        className="text-emerald-600 font-medium text-xs mt-1.5 hover:text-emerald-700 hover:underline inline-block"
      >
        {isExpanded ? 'Show less' : 'Read more'}
      </button>
    </div>
  );
};

export function DayPlanSidebar({ 
  isOpen, 
  onClose, 
  selectedDate, 
  plans, 
  projects,
  onAddNewClick,
  onEditClick,
  onPlanDeleted,
  users = []
}: DayPlanSidebarProps) {
  const { data: session } = useSession();
  const currentUserId = session?.id;
  
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || !selectedDate) return null;

  // ใช้ confirm แบบ toast ของแอป (เหมือนปุ่ม Sign out) แทน window.confirm ของเบราว์เซอร์
  const handleDelete = (plan: Plan) => {
    showToast.confirm(
      "Delete this plan?",
      () => { void deletePlan(plan); },
      plan.location ? `"${plan.location}" will be deleted permanently` : "This plan will be deleted permanently"
    );
  };

  const deletePlan = async (plan: Plan) => {
    try {
      setDeletingId(plan.id);
      const res = await axios.delete(`/api/plans/${plan.id}`);
      if (res.data.status === 'success') {
        showToast.success("Deleted", "Your plan has been deleted successfully.");
        onPlanDeleted();
      } else {
        throw new Error(res.data.message);
      }
    } catch (error: any) {
      console.error("Failed to delete plan:", error);
      showToast.error("Failed to delete plan", error.response?.data?.message || error.message);
    } finally {
      setDeletingId(null);
    }
  };


  const handleJoin = async (plan: Plan) => {
    if (!currentUserId) {
      showToast.error("Error", "Please login to join a plan");
      return;
    }
    setJoiningId(plan.id);
    try {
      const res = await axios.post(`/api/plans/${plan.id}/join`);
      if (res.data.status === 'success' || res.status === 200 || res.status === 201) {
        showToast.success("Joined", "Joined plan successfully!");
        // Small delay to allow Google Sheets to persist before re-fetch
        await new Promise(resolve => setTimeout(resolve, 800));
        onPlanDeleted(); // Triggers a refresh in parent InteractiveCalendar
      } else {
        throw new Error(res.data.message || 'Failed to join plan');
      }
    } catch (error: any) {
      console.error("Failed to join plan:", error);
      showToast.error("Failed to join plan", error.response?.data?.message || error.message);
    } finally {
      setJoiningId(null);
    }
  };

  const handleLeave = async (plan: Plan) => {
    if (!currentUserId) {
      showToast.error("Error", "Please login to leave a plan");
      return;
    }
    setJoiningId(plan.id); // Reusing joiningId state for loading indicator
    try {
      const res = await axios.post(`/api/plans/${plan.id}/leave`);
      if (res.data.status === 'success' || res.status === 200) {
        showToast.success("Left Plan", "You have left the plan");
        // Small delay to allow Google Sheets to persist before re-fetch
        await new Promise(resolve => setTimeout(resolve, 800));
        onPlanDeleted(); // Triggers a refresh
      } else {
        throw new Error(res.data.message || 'Failed to leave plan');
      }
    } catch (error: any) {
      console.error("Failed to leave plan:", error);
      showToast.error("Failed to leave plan", error.response?.data?.message || error.message);
    } finally {
      setJoiningId(null);
    }
  };

  return createPortal(
    <>
      {/* Backdrop */}
      {isOpen && (
        <div 
          className="fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-sm transition-opacity"
          onClick={onClose}
        />
      )}

      {/* Sidebar */}
      <div 
        className={`fixed inset-y-0 right-0 z-50 w-full sm:w-96 bg-white shadow-2xl border-l border-slate-100 transform transition-transform duration-300 ease-in-out flex flex-col ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100 bg-slate-50/50">
          <div>
            <h3 className="text-lg font-semibold text-slate-800">
              {format(selectedDate, 'EEEE')}
            </h3>
            <p className="text-sm text-slate-500">
              {format(selectedDate, 'MMMM do, yyyy')}
            </p>
          </div>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 transition-colors p-2 rounded-full hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-700 uppercase tracking-wider">Plans for today</h4>
            <Button size="sm" onClick={onAddNewClick} className="bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border-0 h-8 px-3">
              <Plus className="w-4 h-4 mr-1" />
              Add Plan
            </Button>
          </div>

          {plans.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
              <AlertCircle className="w-8 h-8 text-slate-300 mb-3" />
              <p className="text-slate-500 font-medium">No plans for this day</p>
              <p className="text-sm text-slate-400 mt-1">Click the button above to add one.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {plans.map((plan) => {
                const isOwner = currentUserId && plan.user_id === currentUserId;
                const cleanCurrentUserId = (currentUserId || '').trim().toLowerCase();
                const rawCompanions = plan.companions || (plan as any).col_10 || (plan as any).col_11 || '';
                const isCompanion = currentUserId && String(rawCompanions).split(',').map(c => c.trim().toLowerCase()).includes(cleanCurrentUserId);
                const isUserInvolved = isOwner || isCompanion;
                const project = projects.find(p => p.id === plan.project_id);
                const isDeleting = deletingId === plan.id;
                const isJoining = joiningId === plan.id;

                // get companion names
                const companionIds = String(rawCompanions).split(',').map(c => c.trim().toLowerCase()).filter(Boolean);
                const companionUsers = users.filter(u => companionIds.includes(String(u.id || '').trim().toLowerCase()));

                const planOwnerUser = users.find(u => u.id === plan.user_id);
                const planOwnerColor = planOwnerUser?.color;

                return (
                  <div key={plan.id} className={`p-4 rounded-xl border ${isOwner ? 'border-emerald-100 bg-emerald-50/30' : isCompanion ? 'border-blue-100 bg-blue-50/30' : 'border-slate-100 bg-slate-50'} relative group`}>
                    
                    {/* Action Buttons */}
                    <div className="absolute top-3 right-3 flex items-center gap-1">
                      {isUserInvolved && (
                        <button 
                          onClick={() => onEditClick(plan)}
                          disabled={isDeleting}
                          className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded transition-colors disabled:opacity-50"
                          title="Edit Plan"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      
                      {isOwner ? (
                        <button 
                          onClick={() => handleDelete(plan)}
                          disabled={isDeleting}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors disabled:opacity-50"
                          title="Delete Plan"
                        >
                          {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin text-red-500" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      ) : isCompanion ? (
                        <button 
                          onClick={() => handleLeave(plan)}
                          disabled={joiningId === plan.id}
                          className="p-1.5 text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded transition-colors disabled:opacity-50"
                          title="Leave Plan"
                        >
                          {joiningId === plan.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-500" /> : <X className="w-3.5 h-3.5" />}
                        </button>
                      ) : (
                        currentUserId && (
                          <button
                            onClick={() => handleJoin(plan)}
                            disabled={joiningId === plan.id}
                            className="text-[10px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-1 rounded border border-slate-200 flex items-center gap-1 transition-colors shrink-0 disabled:opacity-50"
                            title="Join this plan"
                          >
                            {joiningId === plan.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                            {joiningId === plan.id ? 'Joining...' : 'Join'}
                          </button>
                        )
                      )}
                    </div>

                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs pr-16">
                        {/* Owner Badge */}
                        <div 
                          className="flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium"
                          style={{ 
                            backgroundColor: `${planOwnerColor || '#94a3b8'}15`, 
                            color: planOwnerColor || '#64748b', 
                            border: `1px solid ${planOwnerColor || '#cbd5e1'}40` 
                          }}
                        >
                          <User className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[150px]">{plan.name || 'Unknown User'}</span>
                        </div>
                        
                        {/* Companions Badges */}
                        {companionUsers.map(u => (
                          <div 
                            key={u.id}
                            className="flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium"
                            style={{ 
                              backgroundColor: `${u.color || '#94a3b8'}15`, 
                              color: u.color || '#64748b', 
                              border: `1px solid ${u.color || '#cbd5e1'}40` 
                            }}
                          >
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate max-w-[150px]">{u.name_en || u.name_th || u.email || 'Unknown User'}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-start gap-3">
                        <div className="flex-1 min-w-0 pr-16">
                          <div className="space-y-1.5">
                          <div className="flex items-start gap-1.5 text-sm text-slate-600">
                            <MapPin className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />
                            <span className="leading-snug">{plan.location}</span>
                          </div>
                          
                          {parseInt(plan.duration_days || '1') > 1 && (
                            <div className="flex items-center gap-1.5 text-xs text-slate-500">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>{plan.duration_days} Days</span>
                            </div>
                          )}

                          {(plan.start_time || plan.end_time) && (
                            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
                              <Clock className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                              <span>
                                {plan.start_time || '?'} - {plan.end_time || '?'}
                              </span>
                            </div>
                          )}

                          {project && (
                            <div 
                              className="mt-2 inline-flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-medium"
                              style={{
                                backgroundColor: project.color ? `${project.color}15` : '#ffffff',
                                borderColor: project.color ? `${project.color}40` : '#e2e8f0',
                                color: project.color || '#475569'
                              }}
                            >
                              <span 
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: project.color || '#60a5fa' }}
                              ></span>
                              <span className="truncate max-w-[200px]">[{project.project_code}] {project.project_name}</span>
                            </div>
                          )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Full-width plan detail text */}
                    {(plan as any).plan_detail && (
                      <div className="mt-3">
                        <PlanDetailText text={(plan as any).plan_detail} />
                      </div>
                    )}

                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  )
}
