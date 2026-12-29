const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('node-cron', () => ({ schedule: jest.fn() }));

const DAY = 24 * 60 * 60 * 1000;

/** Runs against a real (in-memory) database, because this job removes users' chats. */
describe('daily clean-up of old chats', () => {
  let mongoServer;
  let models;
  let cron;
  let cleanupService;

  beforeAll(async () => {
    delete process.env.CHAT_RETENTION_DAYS;
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    cron = require('node-cron');
    models = require('~/db/models');
    cleanupService = require('./cleanup');
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    cron.schedule.mockClear();
    await models.Conversation.deleteMany({});
    await models.Message.deleteMany({});
    await history('conversations').deleteMany({});
    await history('messages').deleteMany({});
  });

  const history = (name) => mongoose.connection.collection(`${name}_history`);

  /** Written straight to the collection so that updatedAt keeps the age we give it. */
  const addChat = async (conversationId, daysOld, extra = {}) => {
    const updatedAt = new Date(Date.now() - daysOld * DAY);
    const common = { conversationId, user: 'user-1', createdAt: updatedAt, updatedAt };
    await models.Conversation.collection.insertOne({ ...common, title: conversationId, ...extra });
    await models.Message.collection.insertOne({
      ...common,
      messageId: `${conversationId}-message`,
    });
  };

  const chatsLeft = async () =>
    (await models.Conversation.find({}).lean()).map((chat) => chat.conversationId).sort();
  const messagesLeft = async () =>
    (await models.Message.find({}).lean()).map((message) => message.conversationId).sort();

  it('removes chats older than 30 days with their messages, and keeps newer ones', async () => {
    await addChat('31-days-old', 31);
    await addChat('29-days-old', 29);
    await addChat('today', 0);

    await cleanupService.cleanup();

    expect(await chatsLeft()).toEqual(['29-days-old', 'today']);
    expect(await messagesLeft()).toEqual(['29-days-old', 'today']);
  });

  it('keeps the removed chat and its messages, unchanged, in the history', async () => {
    await addChat('old', 31);
    const chat = await models.Conversation.findOne({ conversationId: 'old' }).lean();
    const message = await models.Message.findOne({ conversationId: 'old' }).lean();

    await cleanupService.cleanup();

    const movedToHistoryAt = expect.any(Date);
    expect(await history('conversations').find().toArray()).toEqual([
      { ...chat, movedToHistoryAt },
    ]);
    expect(await history('messages').find().toArray()).toEqual([{ ...message, movedToHistoryAt }]);
  });

  it('removes nothing when the copy to the history fails', async () => {
    await addChat('old', 31);
    const copy = jest
      .spyOn(models.Conversation, 'aggregate')
      .mockRejectedValueOnce(new Error('disk full'));

    await cleanupService.cleanup();
    expect(await chatsLeft()).toEqual(['old']);
    expect(await messagesLeft()).toEqual(['old']);

    copy.mockRestore();
    await cleanupService.cleanup();
    expect(await chatsLeft()).toEqual([]);
    expect(await history('messages').countDocuments()).toBe(1);
  });

  it('keeps a chat and its messages when someone writes in it during the move', async () => {
    await addChat('old', 31);
    const realAggregate = models.Conversation.aggregate.bind(models.Conversation);
    const copy = jest.spyOn(models.Conversation, 'aggregate').mockImplementation(async (steps) => {
      await realAggregate(steps);
      await models.Conversation.collection.updateOne({}, { $set: { updatedAt: new Date() } });
    });

    await cleanupService.cleanup();
    copy.mockRestore();

    expect(await chatsLeft()).toEqual(['old']);
    expect(await messagesLeft()).toEqual(['old']);
  });

  it('erases the history of a user whose account is deleted, and nobody else', async () => {
    await addChat('mine', 31);
    await addChat('theirs', 31, { user: 'user-2' });
    await models.Message.collection.updateOne(
      { conversationId: 'theirs' },
      { $set: { user: 'user-2' } },
    );
    await cleanupService.cleanup();

    await require('~/models').deleteUserChatHistory('user-1');

    for (const name of ['conversations', 'messages']) {
      expect((await history(name).find().toArray()).map((d) => d.conversationId)).toEqual([
        'theirs',
      ]);
    }
  });

  it('keeps a pinned chat and its messages, however old', async () => {
    await addChat('pinned', 400, { pinned: true });

    await cleanupService.cleanup();

    expect(await chatsLeft()).toEqual(['pinned']);
    expect(await messagesLeft()).toEqual(['pinned']);
  });

  it('cleans the chats of every user', async () => {
    await addChat('first-user', 40);
    await addChat('second-user', 40, { user: 'user-2' });

    await cleanupService.cleanup();

    expect(await chatsLeft()).toEqual([]);
  });

  it('still works when the server demands a tenant for every query', async () => {
    process.env.TENANT_ISOLATION_STRICT = 'true';
    try {
      await addChat('old', 40);
      await cleanupService.cleanup();
    } finally {
      delete process.env.TENANT_ISOLATION_STRICT;
    }
    expect(await chatsLeft()).toEqual([]);
  });

  it('is planned for every midnight', async () => {
    cleanupService.startScheduledCleanup();
    expect(cron.schedule).toHaveBeenCalledWith('0 0 * * *', cleanupService.cleanup);
    await cleanupService.cleanup();
  });
});
