import express, { type Request } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { workflowRoutes, type StoredWorkflow } from './services/workflowRoutes';
import { getCompanyColorSeed, renameCompany } from './services/companyService';
import { canManageWorkflows, TaskStatus, type Task, type TeamNotification, type User } from './types';
import cors from 'cors';
import { MongoClient, Collection } from 'mongodb';

const DB_FILE = process.env.DB_FILE_PATH || path.join(process.cwd(), 'db.json');
const DEFAULT_AUTH = {
  id: 'root-admin',
  email: 'tam.agriviet@gmail.com',
  password: '123456789',
  fullName: 'Tam Agriviet',
  jobTitle: 'Hệ thống Quản trị',
  role: 'ADMIN',
  mustChangePassword: false,
  companies: ["Agriviet"]
};

// Initial state if db.json doesn't exist
const initialData = {
  users: [DEFAULT_AUTH],
  tasks: [],
  templates: [],
  settings: { language: 'vi', theme: 'light', soundEnabled: true, appLogo: '/icon.png' }
};

let dbCache: any = null;
let mongoCollection: Collection | null = null;
let workflowCollection: Collection<StoredWorkflow> | undefined;

async function initDb() {
  if (process.env.MONGODB_URI) {
    console.log('Connecting to MongoDB...');
    try {
      const client = new MongoClient(process.env.MONGODB_URI);
      await client.connect();
      const db = client.db('workmanager');
      mongoCollection = db.collection('state');
      workflowCollection = db.collection<StoredWorkflow>('workflows');
      
      const remoteState = await mongoCollection.findOne({ _id: 'global-state' as any });
      if (remoteState && remoteState.data) {
        dbCache = remoteState.data;
        console.log('Loaded state from MongoDB');
      } else {
        await mongoCollection.updateOne({ _id: 'global-state' as any }, { $set: { data: initialData } }, { upsert: true });
        dbCache = initialData;
        console.log('Initialized MongoDB with default data');
      }
    } catch (e) {
      console.error('Failed to connect to MongoDB', e);
      throw e;
    }
  } else {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2));
    }
    dbCache = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    console.log('Loaded state from local db.json');
  }
}

const getDb = async () => {
  if (!dbCache) await initDb();
  return dbCache;
};

const saveDb = async (data: any) => {
  if (mongoCollection) {
    await mongoCollection.updateOne({ _id: 'global-state' as any }, { $set: { data } }, { upsert: true });
  } else {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  }
  dbCache = data;
};

async function startServer() {
  await initDb();

  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });

  const sessions = new Map<string, string>();
  const userTokens = new Map<string, string>();
  const revokeToken = (token: string) => {
    const id = sessions.get(token);
    if (!id) return;
    sessions.delete(token);
    if (userTokens.get(id) === token) userTokens.delete(id);
  };
  const getToken = (req: Request) => req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] ?? '';
  const findSessionUser = async (token: string, db?: any): Promise<User | undefined> => {
    const id = sessions.get(token);
    return id ? (db ?? await getDb()).users.find((user: User) => user.id === id) : undefined;
  };
  const publicState = (db: any) => ({
    ...db,
    users: db.users.map(({ password, ...user }: User) => user)
  });

  app.use(cors());
  app.use('/api/workflows', workflowRoutes(DB_FILE + '.workflows', workflowCollection, req => findSessionUser(getToken(req)), () => io.emit('workflows-updated')));
  app.use(express.json());

  // --- API Routes ---

  app.get('/api/settings', async (req, res) => {
    const db = await getDb();
    const settings = db.settings || { language: 'vi', theme: 'light' };
    res.json({
      ...settings,
      appLogo: settings.appLogo || '/icon.png'
    });
  });

  app.post(['/api/login', '/api/session/recover'], async (req, res) => {
    const { email, password, createSession } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !password) {
      return res.status(401).json({ success: false, message: 'Thông tin đăng nhập không chính xác' });
    }
    const db = await getDb();
    const trimmedEmail = email.trim();
    const exactUser = db.users.find((candidate: User) => candidate.email === trimmedEmail);
    const matchingUsers = exactUser ? [exactUser] : db.users.filter((candidate: User) =>
      typeof candidate.email === 'string' && candidate.email.trim().toLowerCase() === trimmedEmail.toLowerCase()
    );
    const user = matchingUsers.length === 1 && matchingUsers[0].password === password ? matchingUsers[0] : undefined;
    
    if (user) {
      let token: string | undefined;
      const recovering = req.path === '/api/session/recover';
      if (recovering || createSession === true) {
        const previous = userTokens.get(user.id);
        if (recovering && previous) {
          return res.status(409).json({ success: false, message: 'Tài khoản đã có phiên đăng nhập khác.' });
        }
        if (previous) revokeToken(previous);
        token = randomBytes(32).toString('hex');
        sessions.set(token, user.id);
        userTokens.set(user.id, token);
      }
      res.json({ success: true, token, state: { ...publicState(db), currentUser: user } });
    } else {
      res.status(401).json({ success: false, message: 'Thông tin đăng nhập không chính xác' });
    }
  });

  app.post('/api/logout', (req, res) => {
    revokeToken(getToken(req));
    res.sendStatus(204);
  });

  const onlineSockets = new Map<string, string>(); // socket.id -> userId
  const getOnlineUserIds = () => Array.from(new Set(onlineSockets.values()));

  app.get('/api/state', async (req, res) => {
    const db = await getDb();
    res.json({
      ...publicState(db),
      onlineUserIds: getOnlineUserIds()
    });
  });

  app.get('/api/online-users', (req, res) => {
    res.json(getOnlineUserIds());
  });


  const addTeamNotification = (db: any, task: Task) => {
    const owner = db.users.find((user: User) => user.id === task.userId);
    const manager = db.users.find((user: User) => user.id === owner?.reportsTo);
    if (!manager || manager.id === task.userId || manager.role === 'EMPLOYEE') return;
    const notice: TeamNotification = {
      id: randomUUID(),
      recipientId: manager.id,
      employeeId: task.userId,
      taskId: task.id
    };
    (db.teamNotifications ??= []).push(notice);
  };

  let dispatchLock = Promise.resolve();
  const accountActions = new Set(['ADD_USER', 'UPDATE_USER', 'DELETE_USER', 'UPDATE_USER_PASSWORD']);
  const dispatch = (action: { type: string; payload: any }, token = '') => {
    const pending = dispatchLock.then(async () => {
      const currentDb = await getDb();
      if (accountActions.has(action.type)) {
        const actor = await findSessionUser(token, currentDb);
        const permitted = actor && (action.type === 'UPDATE_USER_PASSWORD'
          ? actor.id === action.payload.id
          : canManageWorkflows(actor.role));
        if (!permitted) throw Object.assign(new Error('Forbidden'), { status: 403 });
      }
      const db = structuredClone(currentDb);
      switch (action.type) {
        case 'ADD_TASK': {
          const task = action.payload as Task;
          if (db.tasks.some((existing: Task) => existing.id === task.id)) return;
          const owner = db.users.find((user: User) => user.id === task.userId);
          db.tasks.unshift({ ...task, companyColorSeed: task.companyColorSeed ?? getCompanyColorSeed(owner, task.company) });
          addTeamNotification(db, task);
          break;
        }
        case 'UPDATE_TASK_STATUS': {
          const { id, status, updatedAt, waitingApprovalAt, completedAt } = action.payload;
          const task = db.tasks.find((item: Task) => item.id === id);
          if (!task || task.deletedAt || task.updatedAt > updatedAt) return;
          if (task.status === status && task.updatedAt === updatedAt) return;
          db.tasks = db.tasks.map((item: Task) => item.id === id ? {
            ...item,
            status,
            updatedAt,
            ...(waitingApprovalAt ? { waitingApprovalAt } : {}),
            ...(completedAt !== undefined ? { completedAt } : (status !== TaskStatus.DONE ? { completedAt: undefined } : {}))
          } : item);
          if (task.status !== status && (status === TaskStatus.DONE || status === TaskStatus.WAITING_APPROVAL)) {
            addTeamNotification(db, task);
          }
          break;
        }
        case 'READ_TEAM_NOTIFICATIONS': {
          const { recipientId, ids } = action.payload;
          if (!Array.isArray(ids)) return;
          const readIds = new Set(ids);
          db.teamNotifications = (db.teamNotifications || []).filter((notice: TeamNotification) =>
            notice.recipientId !== recipientId || !readIds.has(notice.id)
          );
          break;
        }
        case 'UPDATE_TASK_DEPARTMENT':
          db.tasks = db.tasks.map((t: any) => t.id === action.payload.id ? { ...t, department: action.payload.department, updatedAt: action.payload.updatedAt } : t);
          break;
        case 'UPDATE_TASK_NOTES':
          db.tasks = db.tasks.map((t: any) => t.id === action.payload.id ? { ...t, notes: action.payload.notes, updatedAt: action.payload.updatedAt } : t);
          break;
        case 'UPDATE_TASK_CONTENT':
          db.tasks = db.tasks.map((t: any) => t.id === action.payload.id ? { ...t, content: action.payload.content, updatedAt: action.payload.updatedAt } : t);
          break;
        case 'UPDATE_TASK_DEADLINE':
          db.tasks = db.tasks.map((t: any) => t.id === action.payload.id ? { ...t, deadline: action.payload.deadline, updatedAt: action.payload.updatedAt } : t);
          break;
        case 'DELETE_TASK':
          db.tasks = db.tasks.map((t: any) => t.id === action.payload.id ? { ...t, deletedAt: action.payload.deletedAt } : t);
          break;
        case 'RENAME_COMPANY': {
          const { userId, oldName, newName } = action.payload;
          if (typeof oldName !== 'string' || typeof newName !== 'string') return;
          const user = db.users.find((item: User) => item.id === userId);
          const renamed = user && renameCompany(user, db.tasks, oldName, newName.trim());
          if (!renamed) return;
          db.users = db.users.map((item: User) => item.id === userId ? renamed.user : item);
          db.tasks = renamed.tasks;
          break;
        }
        case 'UPDATE_USER_COMPANIES':
          db.users = db.users.map((u: any) => u.id === action.payload.id ? { ...u, companies: action.payload.companies } : u);
          break;
        case 'UPDATE_USER_PASSWORD':
          db.users = db.users.map((u: any) => u.id === action.payload.id ? { ...u, password: action.payload.password } : u);
          break;
        case 'ADD_DEPARTMENT':
          if (!(db.departments || []).find((d: any) => d.id === action.payload.id)) {
            db.departments = [...(db.departments || []), action.payload];
          }
          break;
        case 'UPDATE_DEPARTMENT':
          db.departments = (db.departments || []).map((d: any) => d.id === action.payload.id ? { ...d, name: action.payload.name } : d);
          break;
        case 'DELETE_DEPARTMENT':
          db.departments = (db.departments || []).filter((d: any) => d.id !== action.payload.id);
          db.users = db.users.map((u: any) => u.departmentId === action.payload.id ? { ...u, departmentId: undefined } : u);
          break;
        case 'ADD_USER':
          if (!db.users.find((u: any) => u.id === action.payload.id)) {
            db.users.push(action.payload);
          }
          break;
        case 'UPDATE_USER':
          db.users = db.users.map((u: User) => u.id === action.payload.id
            ? { ...u, ...action.payload, password: action.payload.password || u.password }
            : u);
          break;
        case 'DELETE_USER':
          db.users = db.users.filter((u: any) => u.id !== action.payload.id);
          break;
        case 'SETUP_USER':
          db.users = db.users.map((u: any) => u.id === action.payload.id ? { ...u, fullName: action.payload.fullName, jobTitle: action.payload.jobTitle, companies: action.payload.companies } : u);
          break;
        case 'UPDATE_SETTINGS':
          db.settings = action.payload;
          break;
        case 'ADD_TEMPLATE':
          if (!(db.templates || []).find((t: any) => t.id === action.payload.id)) {
            db.templates = [...(db.templates || []), action.payload];
          }
          break;
        case 'DELETE_TEMPLATE':
          db.templates = (db.templates || []).filter((t: any) => t.id !== action.payload.id);
          break;
      }
      await saveDb(db);
      io.emit('state-updated', publicState(db));
      return db;
    });
    dispatchLock = pending.then(() => {}, () => {});
    return pending;
  };

  app.post('/api/dispatch', async (req, res) => {
    const action = req.body;
    if (!action?.type || !action.payload) {
      return res.status(400).json({ success: false });
    }
    try {
      const db = await dispatch(action, getToken(req));
      res.json({ success: true, db: publicState(db ?? await getDb()) });
    } catch (err) {
      if ((err as { status?: number }).status === 403) return res.status(403).json({ success: false });
      console.error('Dispatch error:', err);
      res.status(500).json({ success: false });
    }
  });

  io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    socket.emit('online-users', getOnlineUserIds());

    socket.on('dispatch', (action) => {
      if (!action?.type || !action.payload || accountActions.has(action.type)) return;
      dispatch(action).catch(err => console.error('Socket dispatch error:', err));
    });

    socket.on('user-login', async (userId, token?: string) => {
      if (typeof userId === 'string' && userId) {
        if (token && (await findSessionUser(token))?.id !== userId) return;
        onlineSockets.set(socket.id, userId);
        if (token) socket.broadcast.emit('force-logout', userId);
        io.emit('online-users', getOnlineUserIds());
        socket.emit('state-updated', publicState(await getDb()));
      }
    });

    socket.on('user-logout', () => {
      onlineSockets.delete(socket.id);
      io.emit('online-users', getOnlineUserIds());
    });

    socket.on('disconnect', () => {
      console.log('Client disconnected:', socket.id);
      onlineSockets.delete(socket.id);
      io.emit('online-users', getOnlineUserIds());
    });
  });

  // Vite integration
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/db.json', '**/*.workflows/**'] } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const appRoot = process.env.APP_ROOT || process.cwd();
    const distPath = path.join(appRoot, 'dist');
    app.use(express.static(distPath));
    app.get(/(.*)/, (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 45001;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
