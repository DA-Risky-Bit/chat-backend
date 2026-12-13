import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { Role } from './roles';
import process from 'node:process';

const SECRET = process.env.INTERNAL_JWT_SECRET;
if (!SECRET) throw new Error('INTERNAL_JWT_SECRET is not set');

const AUDIENCE = 'chat';

/// Requires all requests to be logged in
function identity(req: Request, res: Response, next: NextFunction) {
  const t = req.get('x-internal-auth')?.split(', ');
  if (!t) return res.status(401).json({ message: 'Missing identity' });
  try {
    const p = jwt.verify(t[0], SECRET!, {
      algorithms: ['HS256'],
      audience: AUDIENCE,
      issuer: 'gateway',
    });
    if (typeof p === 'string') return res.status(401).json({ message: 'Invalid identity' });
    (req as any).user = { id: p.id, email: p.email, role: p.role };
    if (t.length > 1) {
      const chat_p = jwt.verify(t[1], SECRET!, {
        algorithms: ['HS256'],
        audience: AUDIENCE,
        issuer: 'gateway',
      });
      if (typeof chat_p === 'string') return res.status(401).json({ message: 'Invalid identity' });
      (req as any).chat_user = { id: chat_p.id, email: chat_p.email };
    }
    next();
  } catch {
    res.status(401).json({ message: 'Invalid identity' });
  }
}

/// Requires the user to have exactly this role
const requireRole = (role: (typeof Role)[keyof typeof Role]) => (req: Request, res: Response, next: NextFunction) =>
  (req as any).user?.role === role ? next() : res.status(403).json({ message: 'Forbidden' });

/// Requires admin (shortcut for the common case)
const requireAdmin = requireRole(Role.ADMIN);

export { identity, requireRole, requireAdmin, Role };
