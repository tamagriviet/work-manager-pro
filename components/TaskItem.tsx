
import React, { useState, useRef, useEffect } from 'react';
import { Task, TaskStatus, Language } from '../types';
import { STATUS_LABELS, getCompanyColor } from '../constants';
import { translations } from '../translations';
import { playDoneSound, playInProgressSound, playWaitingApprovalSound } from '../services/soundService';

interface TaskItemProps {
  task: Task;
  language?: Language;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  onContentChange?: (id: string, newContent: string) => void;
  onDeadlineChange?: (id: string, newDeadline?: string) => void;
  onNotesChange?: (id: string, newNotes: string) => void;
  onDepartmentChange?: (id: string, newDepartment?: string) => void;
  onDelete?: (id: string) => void;
  readOnly?: boolean;
  highlighted?: boolean;
}

const TaskItem: React.FC<TaskItemProps> = ({ task, language = 'vi', onStatusChange, onContentChange, onDeadlineChange, onNotesChange, onDepartmentChange, onDelete, readOnly = false, highlighted = false }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(task.content);
  const [editDeadline, setEditDeadline] = useState(task.deadline || '');
  const [editNotes, setEditNotes] = useState(task.notes || '');
  const [editDepartment, setEditDepartment] = useState(task.department || '');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  
  const [isNotesExpanded, setIsNotesExpanded] = useState(false);
  const notesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notesRef.current && !notesRef.current.contains(event.target as Node)) {
        setIsNotesExpanded(false);
      }
    };
    if (isNotesExpanded) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isNotesExpanded]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isEditing]);

  const handleSave = () => {
    setIsEditing(false);
    if (editContent.trim() && editContent !== task.content) {
      onContentChange?.(task.id, editContent.trim());
    } else {
      setEditContent(task.content);
    }
    const currentDeadline = task.deadline || '';
    if (editDeadline !== currentDeadline) {
      onDeadlineChange?.(task.id, editDeadline || undefined);
    }
    const currentNotes = task.notes || '';
    if (editNotes.trim() !== currentNotes.trim()) {
      onNotesChange?.(task.id, editNotes.trim());
    } else {
      setEditNotes(task.notes || '');
    }
    const currentDept = task.department || '';
    if (editDepartment.trim() !== currentDept.trim()) {
      onDepartmentChange?.(task.id, editDepartment.trim() || undefined);
    } else {
      setEditDepartment(task.department || '');
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    setEditContent(task.content);
    setEditDeadline(task.deadline || '');
    setEditNotes(task.notes || '');
    setEditDepartment(task.department || '');
  };

  const t = translations[language] || translations.vi;
  const createdAtDate = new Date(task.createdAt);
  const formattedDate = createdAtDate.toLocaleDateString(language, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const formattedTime = createdAtDate.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const cpColor = getCompanyColor(task.companyColorSeed ?? task.company);
  const isDone = task.status === TaskStatus.DONE;
  const isNotStarted = task.status === TaskStatus.NOT_STARTED;

  return (
    <div className={`w-full max-w-full box-border group p-4 sm:p-5 rounded-[1.2rem] md:rounded-[1.5rem] border-l-[6px] border-t border-r border-b transition-all flex flex-col items-start gap-3 sm:gap-4 overflow-hidden ${
      isDone ? `${highlighted ? '' : 'opacity-50'} bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800` : 
      task.isPriority ? 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900 border-l-rose-500 shadow-rose-100/50 shadow-lg' : 
      `${cpColor.bg} dark:bg-slate-900/40 ${cpColor.border} dark:border-slate-800 border-l-${cpColor.badge.replace('bg-', '')}`
    } ${highlighted ? 'team-task-highlight' : ''} ${!isDone && !readOnly && 'hover:shadow-lg hover:-translate-y-0.5'}`}>
      
      <div className="w-full min-w-0">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          {task.status === TaskStatus.IN_PROGRESS && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-black px-2.5 py-1 rounded-full bg-blue-600 text-white uppercase tracking-widest animate-pulse shrink-0">
              <i className="fas fa-spinner fa-spin text-[8px]"></i> {t.IN_PROGRESS}
            </span>
          )}
          {isNotStarted && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-black px-2.5 py-1 rounded-full bg-slate-400 text-white uppercase tracking-widest shrink-0">
              <i className="fas fa-pause-circle text-[8px]"></i> {t.NOT_STARTED}
            </span>
          )}
          {task.status === TaskStatus.WAITING_APPROVAL && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-black px-2.5 py-1 rounded-full bg-purple-600 text-white uppercase tracking-widest animate-pulse shrink-0">
              <i className="fas fa-hourglass-half text-[8px]"></i> {t.WAITING_APPROVAL}
            </span>
          )}
          {isDone && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-black px-2.5 py-1 rounded-full bg-emerald-600 text-white uppercase tracking-widest shrink-0">
              <i className="fas fa-check-circle text-[8px]"></i> {t.DONE}
            </span>
          )}
          {task.isPriority && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-black px-2.5 py-1 rounded-full bg-rose-600 text-white uppercase tracking-widest shadow-sm shrink-0">
              <i className="fas fa-bolt text-[8px]"></i> {t.isPriority}
            </span>
          )}
          <span className={`text-[9px] md:text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-widest truncate max-w-[160px] shrink-0 ${
            task.isPriority ? 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-400' : `${cpColor.light} dark:bg-slate-800 ${cpColor.text}`
          }`} title={task.company}>
            {task.company}
          </span>
          {task.department && (
            <span className="flex items-center gap-1.5 text-[8px] md:text-[9px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 truncate max-w-[130px] shrink-0" title={task.department}>
              <i className="fas fa-building text-[8px] text-slate-400"></i> {task.department}
            </span>
          )}
          <div className="flex flex-col items-end ml-auto gap-1">
            {task.deadline && (
              <span className={`text-[10px] font-black uppercase tracking-tight ${task.isPriority && !isDone ? 'text-rose-600 dark:text-rose-400' : 'text-blue-500 dark:text-blue-400'}`}>
                <i className="far fa-calendar-alt mr-1"></i> {t.due || 'Hạn'}: {new Date(task.deadline).toLocaleDateString(language, { day: '2-digit', month: '2-digit', year: 'numeric' })}
              </span>
            )}
            {isDone && (
              <span className="text-[10px] font-black uppercase tracking-tight text-emerald-600 dark:text-emerald-400">
                <i className="fas fa-check-double mr-1"></i> {t.completed || 'Hoàn thành'}: {new Date(task.completedAt || task.updatedAt).toLocaleDateString(language, { day: '2-digit', month: '2-digit', year: 'numeric' })} - {new Date(task.completedAt || task.updatedAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            {task.waitingApprovalAt && (
              <span className="text-[10px] font-black uppercase tracking-tight text-purple-600 dark:text-purple-400">
                <i className="fas fa-hourglass-half mr-1"></i> {t.waitingApprovalDate || 'Đợi chốt'}: {new Date(task.waitingApprovalAt).toLocaleDateString(language, { day: '2-digit', month: '2-digit', year: 'numeric' })} - {new Date(task.waitingApprovalAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            <span className="text-[9px] text-slate-400 font-bold uppercase tracking-tight">
              <i className="far fa-clock mr-1"></i> {formattedDate} - {formattedTime}
            </span>
          </div>
        </div>
        {isEditing ? (
          <div className="w-full flex flex-col gap-2 mt-1">
            <textarea
              ref={inputRef}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSave();
                }
                if (e.key === 'Escape') {
                  handleCancel();
                }
              }}
              className="w-full bg-white dark:bg-slate-900 border border-blue-400 dark:border-blue-600 rounded-xl p-2 md:p-3 text-base md:text-lg font-bold text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/50 resize-none overflow-y-auto custom-scrollbar transition-all"
              rows={3}
            />
            <div className="flex items-center gap-2 mt-1">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest min-w-[70px]">Thời hạn:</label>
              <div className="relative flex-1 flex items-center">
                <input 
                  type={editDeadline ? "date" : "text"} 
                  placeholder="Không có deadline"
                  onFocus={(e) => (e.target.type = "date")}
                  onBlur={(e) => { if (!e.target.value) e.target.type = "text"; }}
                  value={editDeadline} 
                  onChange={e => setEditDeadline(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSave();
                    if (e.key === 'Escape') handleCancel();
                  }}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg outline-none text-xs font-bold text-slate-800 dark:text-white focus:ring-2 focus:ring-blue-500/50 transition-all pr-10" 
                />
                {editDeadline && (
                  <button type="button" onClick={() => setEditDeadline('')} className="absolute right-2 text-[10px] font-black text-rose-500 hover:text-rose-600 uppercase tracking-widest px-2 py-1 rounded hover:bg-rose-50 dark:hover:bg-rose-900/30 transition-colors">
                    Xóa
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest min-w-[70px]">Bộ phận:</label>
              <input 
                type="text" 
                placeholder="Bộ phận tương tác"
                value={editDepartment} 
                onChange={e => setEditDepartment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSave();
                  if (e.key === 'Escape') handleCancel();
                }}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg outline-none text-xs font-bold text-slate-800 dark:text-white focus:ring-2 focus:ring-blue-500/50 transition-all" 
              />
            </div>
            <div className="flex items-start gap-2 mt-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest min-w-[70px] mt-3">Ghi chú:</label>
              <textarea
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') handleCancel();
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 text-xs font-medium text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/50 resize-none overflow-y-auto custom-scrollbar transition-all"
                rows={3}
                placeholder="Thêm ghi chú..."
              />
            </div>
            <div className="flex items-center justify-end gap-2 mt-2">
              <button
                onClick={handleCancel}
                className="px-4 py-1.5 rounded-lg text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Hủy
              </button>
              <button
                onClick={handleSave}
                className="px-4 py-1.5 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-colors"
              >
                Lưu
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1 mt-1 w-full">
            <div className="flex items-start gap-2 group/edit w-full">
              <p className={`flex-1 text-slate-800 dark:text-white font-bold text-base md:text-lg leading-snug break-words ${isDone ? 'line-through opacity-40 text-slate-400' : ''}`}>
                {task.content}
              </p>
              {!readOnly && !isDone && (
                <button 
                  onClick={() => { setIsEditing(true); setEditContent(task.content); setEditDeadline(task.deadline || ''); setEditNotes(task.notes || ''); }}
                  className="opacity-0 group-hover/edit:opacity-100 transition-opacity w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900 flex items-center justify-center shrink-0"
                  title="Chỉnh sửa công việc"
                >
                  <i className="fas fa-pen text-xs"></i>
                </button>
              )}
            </div>
            {task.notes && !readOnly && (
              <div 
                ref={notesRef}
                onClick={() => setIsNotesExpanded(true)}
                className={`text-[11px] text-slate-600 dark:text-slate-400 font-medium whitespace-pre-wrap cursor-pointer transition-all duration-300 ${!isNotesExpanded ? 'line-clamp-2' : ''} ${isDone ? 'opacity-50' : ''}`}
              >
                {task.notes}
              </div>
            )}
          </div>
        )}
      </div>

      {!readOnly && (
        <div className="flex items-center gap-1.5 sm:gap-2 w-full mt-2 sm:mt-1 min-w-0">
          <div className={`grid grid-cols-4 flex-1 min-w-0 p-1 rounded-full border bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm ${task.isPriority ? 'border-rose-100 dark:border-rose-900' : cpColor.border + ' dark:border-slate-800'}`}>
            {/* Hiển thị 4 trạng thái */}
            {[TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS, TaskStatus.WAITING_APPROVAL, TaskStatus.DONE].map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => {
                  if (status === TaskStatus.IN_PROGRESS) {
                    playInProgressSound();
                  } else if (status === TaskStatus.WAITING_APPROVAL) {
                    playWaitingApprovalSound();
                  } else if (status === TaskStatus.DONE) {
                    playDoneSound();
                  }
                  onStatusChange?.(task.id, status);
                }}
                title={t[status]}
                className={`px-1 py-1.5 sm:py-2 rounded-full text-[8px] sm:text-[9px] md:text-[9.5px] font-black uppercase tracking-tight transition-all flex items-center justify-center text-center min-w-0 ${
                  task.status === status
                    ? STATUS_LABELS[status].color + " shadow-sm font-black"
                    : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-900/50 font-bold'
                }`}
              >
                <span className="line-clamp-2 break-words text-center leading-tight">
                  {t[status]}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onDelete?.(task.id)}
            className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full flex items-center justify-center text-slate-300 dark:text-slate-600 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-all"
            title={t.delete || "Xóa"}
          >
            <i className="fas fa-trash-alt text-sm"></i>
          </button>
        </div>
      )}
    </div>
  );
};

export default TaskItem;
