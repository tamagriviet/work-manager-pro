
export enum TaskStatus {
  NOT_STARTED = 'NOT_STARTED',
  IN_PROGRESS = 'IN_PROGRESS',
  WAITING_APPROVAL = 'WAITING_APPROVAL',
  DONE = 'DONE'
}

export type UserRole = 'ADMIN' | 'DEPT_HEAD' | 'MANAGER' | 'EMPLOYEE';
export type Language = 'vi' | 'en' | 'zh' | 'ru';
export type Theme = 'light' | 'dark';
export type ReportLayout = 'FLAT' | 'GROUPED_BY_COMPANY';

export interface Department {
  id: string;
  name: string;
  createdAt: string;
}

export interface User {
  id: string;
  email: string;
  password?: string;
  fullName: string;
  jobTitle: string; 
  role: UserRole;
  reportsTo?: string; 
  department?: string; // Tên phòng ban (legacy)
  departmentId?: string; // ID của Sơ đồ/Phòng ban
  mustChangePassword?: boolean;
  companyColorSeeds?: Record<string, string>;
  companies: string[]; // Mỗi user có danh sách công ty riêng
}

export interface Task {
  id: string;
  userId: string; 
  content: string;
  company: string;
  companyColorSeed?: string;
  department?: string; // BỘ PHẬN TƯƠNG TÁC
  createdAt: string; 
  updatedAt: string;
  status: TaskStatus;
  isPriority: boolean;
  deadline?: string;
  deletedAt?: string;
  notes?: string;
  waitingApprovalAt?: string;
  completedAt?: string; // Thời gian hoàn thành
}

export interface ReportTemplate {
  id: string;
  name: string;
  layout: ReportLayout;
  columns: {
    company: boolean;
    content: boolean;
    status: boolean;
    priority: boolean;
    date: boolean;
    pendingTasks: boolean;
  };
}

export interface TeamNotification {
  id: string;
  recipientId: string;
  employeeId: string;
  taskId: string;
}

export interface AppState {
  currentUser: User;
  users: User[]; 
  tasks: Task[]; 
  templates?: ReportTemplate[];
  teamNotifications?: TeamNotification[]; 
  departments?: Department[]; // Danh sách các Sơ đồ phòng ban
  settings: {
    language: Language;
    theme: Theme;
    appLogo?: string; // Logo tùy chỉnh dạng base64
    soundEnabled?: boolean; // Bật tắt âm thanh thông báo
  };
}

declare global {
  interface Window {
    electronAPI?: {
      onUpdateAvailable: (callback: (info: any) => void) => void;
      onUpdateDownloaded: (callback: (info: any) => void) => void;
      onDownloadProgress: (callback: (progressObj: any) => void) => void;
      onUpdateError: (callback: (message: string) => void) => void;
      startDownload: () => void;
      quitAndInstall: () => void;
      setAutostart: (enable: boolean) => Promise<boolean>;
      getAutostart: () => Promise<boolean>;
      setTheme?: (isDark: boolean) => void;
    };
  }
}

export const MAX_WORKFLOW_IMAGE_BYTES = 3 * 1024 * 1024;

export interface Workflow {
  id: string;
  title: string;
  updatedAt: string;
  imageRevision?: string;
}

export const canManageWorkflows = (role: UserRole) =>
  role === 'ADMIN' || role === 'DEPT_HEAD' || role === 'MANAGER';
