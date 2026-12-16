// server.ts
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import path from "path";
import fs from "fs";
import { randomUUID } from "node:crypto";

// services/companyService.ts
function getCompanyColorSeed(user, company) {
  const seeds = user?.companyColorSeeds;
  return seeds && Object.hasOwn(seeds, company) ? seeds[company] : company;
}
function renameCompany(user, tasks, oldName, newName) {
  if (!newName || oldName === newName || !user.companies?.includes(oldName) || user.companies.includes(newName)) {
    return;
  }
  const colorSeed = getCompanyColorSeed(user, oldName);
  const companyColorSeeds = { ...user.companyColorSeeds, [newName]: colorSeed };
  delete companyColorSeeds[oldName];
  return {
    user: {
      ...user,
      companies: user.companies.map((company) => company === oldName ? newName : company),
      companyColorSeeds
    },
    tasks: tasks.map((task) => task.userId === user.id && task.company === oldName ? { ...task, company: newName, companyColorSeed: task.companyColorSeed ?? colorSeed } : task)
  };
}

// server.ts
import cors from "cors";
import { MongoClient } from "mongodb";
var DB_FILE = process.env.DB_FILE_PATH || path.join(process.cwd(), "db.json");
var DEFAULT_AUTH = {
  id: "root-admin",
  email: "tam.agriviet@gmail.com",
  password: "123456789",
  fullName: "Tam Agriviet",
  jobTitle: "H\u1EC7 th\u1ED1ng Qu\u1EA3n tr\u1ECB",
  role: "ADMIN",
  mustChangePassword: false,
  companies: ["Agriviet"]
};
var initialData = {
  users: [DEFAULT_AUTH],
  tasks: [],
  templates: [],
  settings: { language: "vi", theme: "light", soundEnabled: true, appLogo: "/icon.png" }
};
var dbCache = null;
var mongoCollection = null;
async function initDb() {
  if (process.env.MONGODB_URI) {
    console.log("Connecting to MongoDB...");
    try {
      const client = new MongoClient(process.env.MONGODB_URI);
      await client.connect();
      const db = client.db("workmanager");
      mongoCollection = db.collection("state");
      const remoteState = await mongoCollection.findOne({ _id: "global-state" });
      if (remoteState && remoteState.data) {
        dbCache = remoteState.data;
        console.log("Loaded state from MongoDB");
      } else {
        await mongoCollection.updateOne({ _id: "global-state" }, { $set: { data: initialData } }, { upsert: true });
        dbCache = initialData;
        console.log("Initialized MongoDB with default data");
      }
    } catch (e) {
      console.error("Failed to connect to MongoDB", e);
      throw e;
    }
  } else {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2));
    }
    dbCache = JSON.parse(fs.readFileSync(DB_FILE, "utf-8"));
    console.log("Loaded state from local db.json");
  }
}
var getDb = async () => {
  if (!dbCache) await initDb();
  return dbCache;
};
var saveDb = async (data) => {
  if (mongoCollection) {
    await mongoCollection.updateOne({ _id: "global-state" }, { $set: { data } }, { upsert: true });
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
  app.use(cors());
  app.use(express.json());
  app.get("/api/settings", async (req, res) => {
    const db = await getDb();
    const settings = db.settings || { language: "vi", theme: "light" };
    res.json({
      ...settings,
      appLogo: settings.appLogo || "/icon.png"
    });
  });
  app.post("/api/login", async (req, res) => {
    const { email, password } = req.body;
    const db = await getDb();
    const user = db.users.find((u) => u.email === email && u.password === password);
    if (user) {
      res.json({
        success: true,
        state: { ...db, currentUser: user }
      });
    } else {
      res.status(401).json({ success: false, message: "Th\xF4ng tin \u0111\u0103ng nh\u1EADp kh\xF4ng ch\xEDnh x\xE1c" });
    }
  });
  const onlineSockets = /* @__PURE__ */ new Map();
  const getOnlineUserIds = () => Array.from(new Set(onlineSockets.values()));
  app.get("/api/state", async (req, res) => {
    const db = await getDb();
    res.json({
      ...db,
      onlineUserIds: getOnlineUserIds()
    });
  });
  app.get("/api/online-users", (req, res) => {
    res.json(getOnlineUserIds());
  });
  const addTeamNotification = (db, task) => {
    const owner = db.users.find((user) => user.id === task.userId);
    const manager = db.users.find((user) => user.id === owner?.reportsTo);
    if (!manager || manager.id === task.userId || manager.role === "EMPLOYEE") return;
    const notice = {
      id: randomUUID(),
      recipientId: manager.id,
      employeeId: task.userId,
      taskId: task.id
    };
    (db.teamNotifications ??= []).push(notice);
  };
  let dispatchLock = Promise.resolve();
  const dispatch = (action) => {
    const pending = dispatchLock.then(async () => {
      const db = structuredClone(await getDb());
      switch (action.type) {
        case "ADD_TASK": {
          const task = action.payload;
          if (db.tasks.some((existing) => existing.id === task.id)) return;
          const owner = db.users.find((user) => user.id === task.userId);
          db.tasks.unshift({ ...task, companyColorSeed: task.companyColorSeed ?? getCompanyColorSeed(owner, task.company) });
          addTeamNotification(db, task);
          break;
        }
        case "UPDATE_TASK_STATUS": {
          const { id, status, updatedAt, waitingApprovalAt, completedAt } = action.payload;
          const task = db.tasks.find((item) => item.id === id);
          if (!task || task.deletedAt || task.updatedAt > updatedAt) return;
          if (task.status === status && task.updatedAt === updatedAt) return;
          db.tasks = db.tasks.map((item) => item.id === id ? {
            ...item,
            status,
            updatedAt,
            ...waitingApprovalAt ? { waitingApprovalAt } : {},
            ...completedAt !== void 0 ? { completedAt } : status !== "DONE" /* DONE */ ? { completedAt: void 0 } : {}
          } : item);
          if (task.status !== status && (status === "DONE" /* DONE */ || status === "WAITING_APPROVAL" /* WAITING_APPROVAL */)) {
            addTeamNotification(db, task);
          }
          break;
        }
        case "READ_TEAM_NOTIFICATIONS": {
          const { recipientId, ids } = action.payload;
          if (!Array.isArray(ids)) return;
          const readIds = new Set(ids);
          db.teamNotifications = (db.teamNotifications || []).filter(
            (notice) => notice.recipientId !== recipientId || !readIds.has(notice.id)
          );
          break;
        }
        case "UPDATE_TASK_DEPARTMENT":
          db.tasks = db.tasks.map((t) => t.id === action.payload.id ? { ...t, department: action.payload.department, updatedAt: action.payload.updatedAt } : t);
          break;
        case "UPDATE_TASK_NOTES":
          db.tasks = db.tasks.map((t) => t.id === action.payload.id ? { ...t, notes: action.payload.notes, updatedAt: action.payload.updatedAt } : t);
          break;
        case "UPDATE_TASK_CONTENT":
          db.tasks = db.tasks.map((t) => t.id === action.payload.id ? { ...t, content: action.payload.content, updatedAt: action.payload.updatedAt } : t);
          break;
        case "UPDATE_TASK_DEADLINE":
          db.tasks = db.tasks.map((t) => t.id === action.payload.id ? { ...t, deadline: action.payload.deadline, updatedAt: action.payload.updatedAt } : t);
          break;
        case "DELETE_TASK":
          db.tasks = db.tasks.map((t) => t.id === action.payload.id ? { ...t, deletedAt: action.payload.deletedAt } : t);
          break;
        case "RENAME_COMPANY": {
          const { userId, oldName, newName } = action.payload;
          if (typeof oldName !== "string" || typeof newName !== "string") return;
          const user = db.users.find((item) => item.id === userId);
          const renamed = user && renameCompany(user, db.tasks, oldName, newName.trim());
          if (!renamed) return;
          db.users = db.users.map((item) => item.id === userId ? renamed.user : item);
          db.tasks = renamed.tasks;
          break;
        }
        case "UPDATE_USER_COMPANIES":
          db.users = db.users.map((u) => u.id === action.payload.id ? { ...u, companies: action.payload.companies } : u);
          break;
        case "UPDATE_USER_PASSWORD":
          db.users = db.users.map((u) => u.id === action.payload.id ? { ...u, password: action.payload.password } : u);
          break;
        case "ADD_DEPARTMENT":
          if (!(db.departments || []).find((d) => d.id === action.payload.id)) {
            db.departments = [...db.departments || [], action.payload];
          }
          break;
        case "UPDATE_DEPARTMENT":
          db.departments = (db.departments || []).map((d) => d.id === action.payload.id ? { ...d, name: action.payload.name } : d);
          break;
        case "DELETE_DEPARTMENT":
          db.departments = (db.departments || []).filter((d) => d.id !== action.payload.id);
          db.users = db.users.map((u) => u.departmentId === action.payload.id ? { ...u, departmentId: void 0 } : u);
          break;
        case "ADD_USER":
          if (!db.users.find((u) => u.id === action.payload.id)) {
            db.users.push(action.payload);
          }
          break;
        case "UPDATE_USER":
          db.users = db.users.map((u) => u.id === action.payload.id ? action.payload : u);
          break;
        case "DELETE_USER":
          db.users = db.users.filter((u) => u.id !== action.payload.id);
          break;
        case "SETUP_USER":
          db.users = db.users.map((u) => u.id === action.payload.id ? { ...u, fullName: action.payload.fullName, jobTitle: action.payload.jobTitle, companies: action.payload.companies } : u);
          break;
        case "UPDATE_SETTINGS":
          db.settings = action.payload;
          break;
        case "ADD_TEMPLATE":
          if (!(db.templates || []).find((t) => t.id === action.payload.id)) {
            db.templates = [...db.templates || [], action.payload];
          }
          break;
        case "DELETE_TEMPLATE":
          db.templates = (db.templates || []).filter((t) => t.id !== action.payload.id);
          break;
      }
      await saveDb(db);
      io.emit("state-updated", db);
      return db;
    });
    dispatchLock = pending.then(() => {
    }, () => {
    });
    return pending;
  };
  app.post("/api/dispatch", async (req, res) => {
    const action = req.body;
    if (!action?.type || !action.payload) {
      return res.status(400).json({ success: false });
    }
    try {
      const db = await dispatch(action);
      res.json({ success: true, db: db ?? await getDb() });
    } catch (err) {
      console.error("Dispatch error:", err);
      res.status(500).json({ success: false });
    }
  });
  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    socket.emit("online-users", getOnlineUserIds());
    socket.on("dispatch", (action) => {
      if (!action?.type || !action.payload) return;
      dispatch(action).catch((err) => console.error("Socket dispatch error:", err));
    });
    socket.on("user-login", async (userId) => {
      if (userId) {
        onlineSockets.set(socket.id, userId);
        socket.broadcast.emit("force-logout", userId);
        io.emit("online-users", getOnlineUserIds());
        socket.emit("state-updated", await getDb());
      }
    });
    socket.on("user-logout", () => {
      onlineSockets.delete(socket.id);
      io.emit("online-users", getOnlineUserIds());
    });
    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
      onlineSockets.delete(socket.id);
      io.emit("online-users", getOnlineUserIds());
    });
  });
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const appRoot = process.env.APP_ROOT || process.cwd();
    const distPath = path.join(appRoot, "dist");
    app.use(express.static(distPath));
    app.get(/(.*)/, (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  const PORT = Number(process.env.PORT) || 45001;
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
  });
}
startServer();
