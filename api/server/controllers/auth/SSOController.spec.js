const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('~/server/services/AuthService', () => ({ setAuthTokens: jest.fn() }));
jest.mock('~/models', () => ({
  findUser: jest.fn(),
  createUser: jest.fn(),
  updateUser: jest.fn(),
}));

const { setAuthTokens } = require('~/server/services/AuthService');
const { findUser, createUser, updateUser } = require('~/models');
const { ssoController } = require('./SSOController');

const SECRET = 'test-secret';
const CHAT_URL = 'http://chat.test';
const person = { email: 'Pat@Example.com', name: 'Pat Test', role: 'company_user' };
const savedUser = { _id: 'user-1', email: 'pat@example.com', name: 'Pat Test', role: 'USER' };

describe('Centrax sign-on', () => {
  const app = express().get('/sso', ssoController);
  const signOn = (payload, secret = SECRET, options = {}) =>
    request(app)
      .get('/sso')
      .query({ token: jwt.sign(payload, secret, options) });
  const secondsAgo = (seconds) => Math.floor(Date.now() / 1000) - seconds;

  const saved = {};
  beforeEach(() => {
    jest.resetAllMocks();
    for (const key of ['SSO_SHARED_SECRET', 'SSO_CLOCK_TOLERANCE', 'DOMAIN_CLIENT']) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.SSO_SHARED_SECRET = SECRET;
    process.env.DOMAIN_CLIENT = CHAT_URL;
    findUser.mockResolvedValue(savedUser);
    updateUser.mockImplementation(async (id, updates) => ({ ...savedUser, ...updates }));
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('signs in a known user and opens the chat', async () => {
    const res = await signOn(person);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(CHAT_URL);
    expect(findUser).toHaveBeenCalledWith({ email: 'pat@example.com' });
    expect(setAuthTokens).toHaveBeenCalledWith('user-1', expect.anything());
    expect(createUser).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('marks a new sign-in for one minute, so the idle logout starts again', async () => {
    const res = await signOn(person);
    const marker = res.headers['set-cookie'].find((c) => c.startsWith('fresh_sign_in=1'));

    expect(marker).toContain('Max-Age=60');
    expect(marker).not.toContain('HttpOnly');
  });

  it('creates an account for a new user', async () => {
    findUser.mockResolvedValue(null);
    createUser.mockResolvedValue(savedUser);

    const res = await signOn(person);

    expect(res.status).toBe(302);
    expect(createUser.mock.calls[0][0]).toMatchObject({
      provider: 'sso',
      email: 'pat@example.com',
      role: 'USER',
      emailVerified: true,
    });
  });

  it.each([
    ['super_admin', 'ADMIN'],
    ['company_admin', 'ADMIN'],
    ['company_user', 'USER'],
    ['manager', 'USER'],
    ['client_user', 'USER'],
    ['mid_level_user', 'USER'],
  ])('gives Centrax role %s the chat role %s', async (role, chatRole) => {
    findUser.mockResolvedValue(null);
    createUser.mockResolvedValue(savedUser);
    await signOn({ ...person, role });
    expect(createUser.mock.calls[0][0].role).toBe(chatRole);
  });

  it('takes admin rights away when Centrax no longer gives them', async () => {
    findUser.mockResolvedValue({ ...savedUser, role: 'ADMIN' });
    await signOn(person);
    expect(updateUser).toHaveBeenCalledWith('user-1', { role: 'USER' });
  });

  it('accepts a token when the two server clocks differ a little', async () => {
    expect((await signOn({ ...person, iat: secondsAgo(200) })).status).toBe(302);
  });

  describe('refuses', () => {
    const expectNobodySignedIn = () => {
      expect(setAuthTokens).not.toHaveBeenCalled();
      expect(createUser).not.toHaveBeenCalled();
    };

    it.each([
      ['an old token', { iat: Math.floor(Date.now() / 1000) - 1000 }, SECRET, {}, 401],
      ['a wrong secret', {}, 'other-secret', {}, 401],
      ['another signing method', {}, SECRET, { algorithm: 'HS512' }, 401],
      ['an unknown role', { role: 'boss' }, SECRET, {}, 400],
      ['a bad email', { email: 'not-an-email' }, SECRET, {}, 400],
      ['an empty name', { name: '' }, SECRET, {}, 400],
    ])('%s', async (_what, change, secret, options, status) => {
      expect((await signOn({ ...person, ...change }, secret, options)).status).toBe(status);
      expectNobodySignedIn();
    });

    it('a request without a token', async () => {
      expect((await request(app).get('/sso')).status).toBe(400);
      expectNobodySignedIn();
    });

    it('everyone when the shared secret is not set', async () => {
      delete process.env.SSO_SHARED_SECRET;
      expect((await signOn(person)).status).toBe(500);
      expectNobodySignedIn();
    });
  });
});
