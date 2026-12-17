import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';

const cookieName = 'redrive_session';

export function setSessionCookie(res, userId) {
  const token = jwt.sign({ sub: String(userId) }, env.JWT_SECRET, { expiresIn: '1d' });
  res.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.NODE_ENV === 'production',
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.NODE_ENV === 'production',
    path: '/',
  });
}

export function requireAuth(req, _res, next) {
  const token = req.cookies?.[cookieName];
  if (!token) return next(new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    req.userId = payload.sub;
    next();
  } catch {
    next(new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  }
}
