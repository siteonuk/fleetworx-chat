const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mockUser;
jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  generateCheckAccess: jest.fn(() => (_req, _res, next) => next()),
  createAgentMemoryPartitionMiddleware: () => (_req, _res, next) => next(),
}));
jest.mock('~/server/services/PermissionService', () => ({
  checkPermission: jest.fn(),
  findAccessibleResources: jest.fn().mockResolvedValue([]),
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({ hasCapability: jest.fn() }));
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.user = mockUser;
    next();
  },
  configMiddleware: (_req, _res, next) => next(),
}));

/** Real (in-memory) database: these rules decide who can change whose memories. */
describe('memories shared between admins', () => {
  let mongoServer;
  let models;
  let app;
  const people = {};

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    models = require('~/db/models');
    app = express();
    app.use(express.json());
    app.use('/api/memories', require('./memories'));
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await models.User.deleteMany({});
    await models.MemoryEntry.deleteMany({});
    for (const [name, role] of [
      ['adminOne', 'ADMIN'],
      ['adminTwo', 'ADMIN'],
      ['user', 'USER'],
    ]) {
      const { insertedId } = await models.User.collection.insertOne({
        name,
        role,
        email: `${name}@example.com`,
      });
      people[name] = { id: insertedId.toString(), role };
    }
  });

  const addMemory = (owner, key, extra = {}) =>
    models.MemoryEntry.create({ userId: people[owner].id, key, value: 'old', ...extra });
  const valueOf = async (memory) => (await models.MemoryEntry.findById(memory._id).lean())?.value;
  const actAs = (name) => {
    mockUser = people[name];
  };

  it('shows an admin the memories of all admins, but not of other users', async () => {
    await addMemory('adminOne', 'first');
    await addMemory('adminTwo', 'second');
    await addMemory('user', 'private');
    actAs('adminOne');

    const res = await request(app).get('/api/memories');
    expect(res.body.memories.map((m) => m.key).sort()).toEqual(['first', 'second']);
  });

  it.each(['id', 'key'])(
    'lets an admin change and delete another admin memory by %s',
    async (by) => {
      const memory = await addMemory('adminTwo', 'second');
      const path = by === 'id' ? `/api/memories/id/${memory._id}` : '/api/memories/second';
      actAs('adminOne');

      expect((await request(app).patch(path).send({ value: 'new' })).status).toBe(200);
      expect(await valueOf(memory)).toBe('new');
      const stored = await models.MemoryEntry.findById(memory._id).lean();
      expect(stored.userId.toString()).toBe(people.adminTwo.id);

      expect((await request(app).delete(path)).status).toBe(200);
      expect(await valueOf(memory)).toBeUndefined();
    },
  );

  it.each([
    ['a user', 'an admin', 'user', 'adminOne'],
    ['an admin', 'a user', 'adminOne', 'user'],
  ])('does not let %s touch the memory of %s', async (_who, _whose, asker, owner) => {
    const memory = await addMemory(owner, 'secret');
    actAs(asker);

    for (const path of [`/api/memories/id/${memory._id}`, '/api/memories/secret']) {
      expect((await request(app).patch(path).send({ value: 'new' })).status).toBe(404);
      expect((await request(app).delete(path)).status).toBe(404);
    }
    expect(await valueOf(memory)).toBe('old');
  });

  it('changes only the personal memory when one agent has a memory with the same name', async () => {
    const agentMemory = await addMemory('user', 'timezone', { agentId: 'agent-1' });
    const personal = await addMemory('user', 'timezone');
    actAs('user');

    const res = await request(app).patch('/api/memories/timezone').send({ value: 'new' });

    expect(res.body.memory._id).toBe(personal._id.toString());
    expect(await valueOf(personal)).toBe('new');
    expect(await valueOf(agentMemory)).toBe('old');
  });
});
