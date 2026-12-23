// server.ts
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import path2 from "path";
import fs2 from "fs";
import { randomBytes, randomUUID as randomUUID2 } from "node:crypto";

// services/workflowRoutes.ts
import { Router, json } from "express";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// types.ts
var MAX_WORKFLOW_IMAGE_BYTES = 3 * 1024 * 1024;
var canManageWorkflows = (role) => role === "ADMIN" || role === "DEPT_HEAD" || role === "MANAGER";

// services/workflowRoutes.ts
function readImage(value) {
  if (typeof value !== "string" || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error("Vui l\xF2ng ch\u1ECDn \u1EA3nh PNG, JPEG, GIF ho\u1EB7c WebP.");
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.length > MAX_WORKFLOW_IMAGE_BYTES) throw new Error("\u1EA2nh kh\xF4ng \u0111\u01B0\u1EE3c v\u01B0\u1EE3t qu\xE1 3 MB.");
  const format = bytes.subarray(0, 12).toString("hex");
  if (format.startsWith("89504e470d0a1a0a")) return { image: value, mime: "image/png" };
  if (format.startsWith("ffd8ff")) return { image: value, mime: "image/jpeg" };
  if (/^47494638(37|39)61/.test(format)) return { image: value, mime: "image/gif" };
  if (format.startsWith("52494646") && format.slice(16) === "57454250") return { image: value, mime: "image/webp" };
  throw new Error("Vui l\xF2ng ch\u1ECDn \u1EA3nh PNG, JPEG, GIF ho\u1EB7c WebP.");
}
function workflowRoutes(directory, collection, findUser, onChanged) {
  const router = Router();
  const fileFor = (id) => path.join(directory, id + ".json");
  const details = ({ id, title, updatedAt, imageRevision }) => ({ id, title, updatedAt, imageRevision });
  const readLocal = (id) => {
    try {
      return JSON.parse(fs.readFileSync(fileFor(id), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };
  const saveLocal = (workflow) => {
    fs.mkdirSync(directory, { recursive: true });
    const temporary = fileFor(workflow.id) + ".tmp";
    try {
      fs.writeFileSync(temporary, JSON.stringify(workflow));
      fs.renameSync(temporary, fileFor(workflow.id));
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  };
  router.use(async (req, res, next) => {
    const user = await findUser(req);
    if (!user) {
      res.status(401).json({ message: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp l\u1EA1i \u0111\u1EC3 m\u1EDF Quy tr\xECnh l\xE0m vi\u1EC7c." });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD" && !canManageWorkflows(user.role)) {
      res.status(403).json({ message: "Ch\u1EC9 ng\u01B0\u1EDDi qu\u1EA3n l\xFD \u0111\u01B0\u1EE3c ch\u1EC9nh s\u1EEDa quy tr\xECnh." });
      return;
    }
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(json({ limit: Math.ceil(MAX_WORKFLOW_IMAGE_BYTES / 3) * 4 + 8192 }));
  router.param("id", (_req, res, next, id) => {
    if (!/^[a-f0-9-]{36}$/.test(id)) {
      res.status(404).json({ message: "Kh\xF4ng t\xECm th\u1EA5y quy tr\xECnh." });
      return;
    }
    next();
  });
  router.get("/", async (_req, res) => {
    const workflows = collection ? await collection.find({}, { projection: { image: 0, mime: 0 } }).toArray() : fs.existsSync(directory) ? fs.readdirSync(directory).filter((file) => /^[a-f0-9-]{36}\.json$/.test(file)).map((file) => readLocal(file.slice(0, -5))).filter((item) => item !== null) : [];
    res.json(workflows.map(details).sort((a, b) => a.title.localeCompare(b.title, "vi")));
  });
  router.get("/:id/image", async (req, res) => {
    const { id } = req.params;
    const workflow = collection ? await collection.findOne({ id }) : readLocal(id);
    if (!workflow) {
      res.status(404).json({ message: "Kh\xF4ng t\xECm th\u1EA5y quy tr\xECnh." });
      return;
    }
    if (req.query.revision !== void 0 && req.query.revision !== (workflow.imageRevision ?? workflow.updatedAt)) {
      res.status(409).json({ message: "\u1EA2nh quy tr\xECnh v\u1EEBa thay \u0111\u1ED5i. Vui l\xF2ng th\u1EED l\u1EA1i." });
      return;
    }
    res.set("X-Content-Type-Options", "nosniff");
    res.type(workflow.mime).send(Buffer.from(workflow.image, "base64"));
  });
  const parseChanges = (body, requireImage) => {
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 120) throw new Error("Nh\u1EADp t\xEAn quy tr\xECnh t\u1ED1i \u0111a 120 k\xFD t\u1EF1.");
    return { title, ...requireImage || body.image !== void 0 ? readImage(body.image) : {} };
  };
  router.post("/", async (req, res) => {
    let changes;
    try {
      changes = parseChanges(req.body, true);
    } catch (error) {
      res.status(400).json({ message: error.message });
      return;
    }
    const workflow = { ...changes, id: randomUUID(), imageRevision: randomUUID(), updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (collection) await collection.insertOne(workflow);
    else saveLocal(workflow);
    onChanged();
    res.status(201).json(details(workflow));
  });
  router.put("/:id", async (req, res) => {
    let changes;
    try {
      changes = parseChanges(req.body, false);
    } catch (error) {
      res.status(400).json({ message: error.message });
      return;
    }
    const { id } = req.params;
    const update = { ...changes, ...changes.image ? { imageRevision: randomUUID() } : {}, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    let workflow;
    if (collection) {
      workflow = await collection.findOneAndUpdate({ id }, { $set: update }, { returnDocument: "after" });
    } else {
      const previous = readLocal(id);
      if (previous) {
        workflow = { ...previous, ...update };
        saveLocal(workflow);
      }
    }
    if (!workflow) {
      res.status(404).json({ message: "Kh\xF4ng t\xECm th\u1EA5y quy tr\xECnh." });
      return;
    }
    onChanged();
    res.json(details(workflow));
  });
  router.delete("/:id", async (req, res) => {
    const { id } = req.params;
    if (collection) await collection.deleteOne({ id });
    else fs.rmSync(fileFor(id), { force: true });
    onChanged();
    res.sendStatus(204);
  });
  router.use((error, _req, res, _next) => {
    if (error.status === 413) res.status(413).json({ message: "\u1EA2nh kh\xF4ng \u0111\u01B0\u1EE3c v\u01B0\u1EE3t qu\xE1 3 MB." });
    else if (error.status === 400) res.status(400).json({ message: "D\u1EEF li\u1EC7u quy tr\xECnh kh\xF4ng h\u1EE3p l\u1EC7." });
    else {
      console.error("Workflow request failed:", error);
      res.status(500).json({ message: "Kh\xF4ng th\u1EC3 x\u1EED l\xFD quy tr\xECnh. Vui l\xF2ng th\u1EED l\u1EA1i." });
    }
  });
  return router;
}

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
var DB_FILE = process.env.DB_FILE_PATH || path2.join(process.cwd(), "db.json");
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
var workflowCollection;
async function initDb() {
  if (process.env.MONGODB_URI) {
    console.log("Connecting to MongoDB...");
    try {
      const client = new MongoClient(process.env.MONGODB_URI);
      await client.connect();
      const db = client.db("workmanager");
      mongoCollection = db.collection("state");
      workflowCollection = db.collection("workflows");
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
    if (!fs2.existsSync(DB_FILE)) {
      fs2.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2));
    }
    dbCache = JSON.parse(fs2.readFileSync(DB_FILE, "utf-8"));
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
    fs2.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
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
  const sessions = /* @__PURE__ */ new Map();
  const userTokens = /* @__PURE__ */ new Map();
  const revokeToken = (token) => {
    const id = sessions.get(token);
    if (!id) return;
    sessions.delete(token);
    if (userTokens.get(id) === token) userTokens.delete(id);
  };
  const getToken = (req) => req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] ?? "";
  const findSessionUser = async (token, db) => {
    const id = sessions.get(token);
    return id ? (db ?? await getDb()).users.find((user) => user.id === id) : void 0;
  };
  const publicState = (db) => ({
    ...db,
    users: db.users.map(({ password, ...user }) => user)
  });
  app.use(cors());
  app.use("/api/workflows", workflowRoutes(DB_FILE + ".workflows", workflowCollection, (req) => findSessionUser(getToken(req)), () => io.emit("workflows-updated")));
  app.use(express.json());
  app.get("/api/settings", async (req, res) => {
    const db = await getDb();
    const settings = db.settings || { language: "vi", theme: "light" };
    res.json({
      ...settings,
      appLogo: settings.appLogo || "/icon.png"
    });
  });
  app.post(["/api/login", "/api/session/recover"], async (req, res) => {
    const { email, password, createSession } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string" || !password) {
      return res.status(401).json({ success: false, message: "Th\xF4ng tin \u0111\u0103ng nh\u1EADp kh\xF4ng ch\xEDnh x\xE1c" });
    }
    const db = await getDb();
    const trimmedEmail = email.trim();
    const exactUser = db.users.find((candidate) => candidate.email === trimmedEmail);
    const matchingUsers = exactUser ? [exactUser] : db.users.filter(
      (candidate) => typeof candidate.email === "string" && candidate.email.trim().toLowerCase() === trimmedEmail.toLowerCase()
    );
    const user = matchingUsers.length === 1 && matchingUsers[0].password === password ? matchingUsers[0] : void 0;
    if (user) {
      let token;
      const recovering = req.path === "/api/session/recover";
      if (recovering || createSession === true) {
        const previous = userTokens.get(user.id);
        if (recovering && previous) {
          return res.status(409).json({ success: false, message: "T\xE0i kho\u1EA3n \u0111\xE3 c\xF3 phi\xEAn \u0111\u0103ng nh\u1EADp kh\xE1c." });
        }
        if (previous) revokeToken(previous);
        token = randomBytes(32).toString("hex");
        sessions.set(token, user.id);
        userTokens.set(user.id, token);
      }
      res.json({ success: true, token, state: { ...publicState(db), currentUser: user } });
    } else {
      res.status(401).json({ success: false, message: "Th\xF4ng tin \u0111\u0103ng nh\u1EADp kh\xF4ng ch\xEDnh x\xE1c" });
    }
  });
  app.post("/api/logout", (req, res) => {
    revokeToken(getToken(req));
    res.sendStatus(204);
  });
  const onlineSockets = /* @__PURE__ */ new Map();
  const getOnlineUserIds = () => Array.from(new Set(onlineSockets.values()));
  app.get("/api/state", async (req, res) => {
    const db = await getDb();
    res.json({
      ...publicState(db),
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
      id: randomUUID2(),
      recipientId: manager.id,
      employeeId: task.userId,
      taskId: task.id
    };
    (db.teamNotifications ??= []).push(notice);
  };
  let dispatchLock = Promise.resolve();
  const accountActions = /* @__PURE__ */ new Set(["ADD_USER", "UPDATE_USER", "DELETE_USER", "UPDATE_USER_PASSWORD"]);
  const dispatch = (action, token = "") => {
    const pending = dispatchLock.then(async () => {
      const currentDb = await getDb();
      if (accountActions.has(action.type)) {
        const actor = await findSessionUser(token, currentDb);
        const permitted = actor && (action.type === "UPDATE_USER_PASSWORD" ? actor.id === action.payload.id : canManageWorkflows(actor.role));
        if (!permitted) throw Object.assign(new Error("Forbidden"), { status: 403 });
      }
      const db = structuredClone(currentDb);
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
          db.users = db.users.map((u) => u.id === action.payload.id ? { ...u, ...action.payload, password: action.payload.password || u.password } : u);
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
      io.emit("state-updated", publicState(db));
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
      const db = await dispatch(action, getToken(req));
      res.json({ success: true, db: publicState(db ?? await getDb()) });
    } catch (err) {
      if (err.status === 403) return res.status(403).json({ success: false });
      console.error("Dispatch error:", err);
      res.status(500).json({ success: false });
    }
  });
  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    socket.emit("online-users", getOnlineUserIds());
    socket.on("dispatch", (action) => {
      if (!action?.type || !action.payload || accountActions.has(action.type)) return;
      dispatch(action).catch((err) => console.error("Socket dispatch error:", err));
    });
    socket.on("user-login", async (userId, token) => {
      if (typeof userId === "string" && userId) {
        if (token && (await findSessionUser(token))?.id !== userId) return;
        onlineSockets.set(socket.id, userId);
        if (token) socket.broadcast.emit("force-logout", userId);
        io.emit("online-users", getOnlineUserIds());
        socket.emit("state-updated", publicState(await getDb()));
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
      server: { middlewareMode: true, fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/db.json", "**/*.workflows/**"] } },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const appRoot = process.env.APP_ROOT || process.cwd();
    const distPath = path2.join(appRoot, "dist");
    app.use(express.static(distPath));
    app.get(/(.*)/, (req, res) => {
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  const PORT = Number(process.env.PORT) || 45001;
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
  });
}
startServer();
