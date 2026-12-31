const express = require('express');
const request = require('supertest');
const cookieParser = require('cookie-parser');

jest.mock('~/models', () => ({ findSession: jest.fn() }));
jest.mock('@librechat/data-schemas', () => ({
  logger: { error: jest.fn() },
  runAsSystem: (run) => run(),
}));

const { findSession } = require('~/models');
const requireLoginForFiles = require('./requireLoginForFiles');

const app = express();
app.use(cookieParser());
app.use('/files', requireLoginForFiles, (_req, res) => res.send('the file'));

const openFile = (cookie) => {
  const call = request(app).get('/files/cost.csv');
  return cookie ? call.set('Cookie', cookie) : call;
};

describe('requireLoginForFiles', () => {
  beforeEach(() => jest.resetAllMocks());

  it('sends the file to a signed-in user', async () => {
    findSession.mockResolvedValue({ _id: 'session' });
    const res = await openFile('refreshToken=good');
    expect(res.status).toBe(200);
    expect(res.text).toBe('the file');
    expect(findSession).toHaveBeenCalledWith({ refreshToken: 'good' });
  });

  it('refuses without a cookie, and does not ask the database', async () => {
    const res = await openFile();
    expect(res.status).toBe(401);
    expect(findSession).not.toHaveBeenCalled();
  });

  it('refuses after sign-out: the session is gone', async () => {
    findSession.mockResolvedValue(null);
    expect((await openFile('refreshToken=old')).status).toBe(401);
  });

  it('never sends the file when the check itself fails', async () => {
    findSession.mockRejectedValue(new Error('database down'));
    const res = await openFile('refreshToken=good');
    expect(res.status).toBe(503);
    expect(res.text).not.toContain('the file');
  });
});
