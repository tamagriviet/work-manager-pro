import { Router, json, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Collection } from 'mongodb';
import { MAX_WORKFLOW_IMAGE_BYTES, canManageWorkflows, type User, type Workflow } from '../types';

type WorkflowImage = { image: string; mime: string };
type StoredWorkflow = Workflow & WorkflowImage;
type WorkflowChanges = { title: string } & Partial<WorkflowImage>;

function readImage(value: unknown): WorkflowImage {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('Vui lòng chọn ảnh PNG, JPEG, GIF hoặc WebP.');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > MAX_WORKFLOW_IMAGE_BYTES) throw new Error('Ảnh không được vượt quá 3 MB.');
  const format = bytes.subarray(0, 12).toString('hex');
  if (format.startsWith('89504e470d0a1a0a')) return { image: value, mime: 'image/png' };
  if (format.startsWith('ffd8ff')) return { image: value, mime: 'image/jpeg' };
  if (/^47494638(37|39)61/.test(format)) return { image: value, mime: 'image/gif' };
  if (format.startsWith('52494646') && format.slice(16) === '57454250') return { image: value, mime: 'image/webp' };
  throw new Error('Vui lòng chọn ảnh PNG, JPEG, GIF hoặc WebP.');
}

export function workflowRoutes(
  directory: string,
  collection: Collection<StoredWorkflow> | undefined,
  findUser: (req: Request) => Promise<User | undefined>,
  onChanged: () => void
) {
  const router = Router();
  const fileFor = (id: string) => path.join(directory, id + '.json');
  const details = ({ id, title, updatedAt, imageRevision }: Workflow): Workflow => ({ id, title, updatedAt, imageRevision });

  const readLocal = (id: string): StoredWorkflow | null => {
    try {
      return JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };

  const saveLocal = (workflow: StoredWorkflow) => {
    fs.mkdirSync(directory, { recursive: true });
    const temporary = fileFor(workflow.id) + '.tmp';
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
      res.status(401).json({ message: 'Vui lòng đăng nhập lại để mở Quy trình làm việc.' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !canManageWorkflows(user.role)) {
      res.status(403).json({ message: 'Chỉ người quản lý được chỉnh sửa quy trình.' });
      return;
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(json({ limit: Math.ceil(MAX_WORKFLOW_IMAGE_BYTES / 3) * 4 + 8192 }));
  router.param('id', (_req, res, next, id) => {
    if (!/^[a-f0-9-]{36}$/.test(id)) {
      res.status(404).json({ message: 'Không tìm thấy quy trình.' });
      return;
    }
    next();
  });

  router.get('/', async (_req, res) => {
    const workflows = collection
      ? await collection.find({}, { projection: { image: 0, mime: 0 } }).toArray()
      : fs.existsSync(directory)
        ? fs.readdirSync(directory).filter(file => /^[a-f0-9-]{36}\.json$/.test(file))
          .map(file => readLocal(file.slice(0, -5))).filter(item => item !== null)
        : [];
    res.json(workflows.map(details).sort((a, b) => a.title.localeCompare(b.title, 'vi')));
  });

  router.get('/:id/image', async (req, res) => {
    const { id } = req.params;
    const workflow = collection ? await collection.findOne({ id }) : readLocal(id);
    if (!workflow) {
      res.status(404).json({ message: 'Không tìm thấy quy trình.' });
      return;
    }
    if (req.query.revision !== undefined && req.query.revision !== (workflow.imageRevision ?? workflow.updatedAt)) {
      res.status(409).json({ message: 'Ảnh quy trình vừa thay đổi. Vui lòng thử lại.' });
      return;
    }
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(workflow.mime).send(Buffer.from(workflow.image, 'base64'));
  });

  const parseChanges = (body: any, requireImage: boolean): WorkflowChanges => {
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 120) throw new Error('Nhập tên quy trình tối đa 120 ký tự.');
    return { title, ...(requireImage || body.image !== undefined ? readImage(body.image) : {}) };
  };

  router.post('/', async (req, res) => {
    let changes: WorkflowChanges;
    try {
      changes = parseChanges(req.body, true);
    } catch (error) {
      res.status(400).json({ message: (error as Error).message });
      return;
    }
    const workflow = { ...changes, id: randomUUID(), imageRevision: randomUUID(), updatedAt: new Date().toISOString() } as StoredWorkflow;
    if (collection) await collection.insertOne(workflow);
    else saveLocal(workflow);
    onChanged();
    res.status(201).json(details(workflow));
  });

  router.put('/:id', async (req, res) => {
    let changes: WorkflowChanges;
    try {
      changes = parseChanges(req.body, false);
    } catch (error) {
      res.status(400).json({ message: (error as Error).message });
      return;
    }
    const { id } = req.params;
    const update = { ...changes, ...(changes.image ? { imageRevision: randomUUID() } : {}), updatedAt: new Date().toISOString() };
    let workflow;
    if (collection) {
      workflow = await collection.findOneAndUpdate({ id }, { $set: update }, { returnDocument: 'after' });
    } else {
      const previous = readLocal(id);
      if (previous) {
        workflow = { ...previous, ...update };
        saveLocal(workflow);
      }
    }
    if (!workflow) {
      res.status(404).json({ message: 'Không tìm thấy quy trình.' });
      return;
    }
    onChanged();
    res.json(details(workflow));
  });

  router.delete('/:id', async (req, res) => {
    const { id } = req.params;
    if (collection) await collection.deleteOne({ id });
    else fs.rmSync(fileFor(id), { force: true });
    onChanged();
    res.sendStatus(204);
  });

  router.use((error: { status?: number }, _req: Request, res: import('express').Response, _next: import('express').NextFunction) => {
    if (error.status === 413) res.status(413).json({ message: 'Ảnh không được vượt quá 3 MB.' });
    else if (error.status === 400) res.status(400).json({ message: 'Dữ liệu quy trình không hợp lệ.' });
    else {
      console.error('Workflow request failed:', error);
      res.status(500).json({ message: 'Không thể xử lý quy trình. Vui lòng thử lại.' });
    }
  });
  return router;
}

export type { StoredWorkflow };
