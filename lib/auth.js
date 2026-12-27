// lib/auth.js
// ══════════════════════════════════════════════════════════════════════════════
// AUTH HELPERS — JWT signing/verification + bcrypt password hashing
// ══════════════════════════════════════════════════════════════════════════════

import jwt    from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const JWT_SECRET  = process.env.JWT_SECRET;
const JWT_EXPIRES = '30d'; // token valid for 30 days
const SALT_ROUNDS = 12;

// ── JWT ───────────────────────────────────────────────────────────────────────
export function signToken(payload) {
    if (!JWT_SECRET) throw new Error('JWT_SECRET not configured');
    return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

export function verifyToken(token) {
    if (!JWT_SECRET) throw new Error('JWT_SECRET not configured');
    try {
        return jwt.verify(token, JWT_SECRET);
    } catch {
        return null;
    }
}

// ── EXTRACT TOKEN FROM REQUEST ────────────────────────────────────────────────
export function extractToken(req) {
    // Check Authorization header first
    const authHeader = req.headers['authorization'];
    if (authHeader?.startsWith('Bearer ')) {
        return authHeader.slice(7);
    }
    // Fallback to body
    return req.body?.authToken || null;
}

// ── VERIFY REQUEST AUTH — returns user or null ────────────────────────────────
export function getAuthUser(req) {
    const token = extractToken(req);
    if (!token) return null;
    return verifyToken(token);
}

// ── BCRYPT ────────────────────────────────────────────────────────────────────
export async function hashPassword(password) {
    return bcrypt.hash(password, SALT_ROUNDS);
}

export async function comparePassword(password, hash) {
    return bcrypt.compare(password, hash);
}

// ── VALIDATION ────────────────────────────────────────────────────────────────
export function validateEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function validatePassword(password) {
    if (!password || password.length < 8) return 'Password must be at least 8 characters.';
    if (!/[A-Z]/.test(password))          return 'Password must contain at least one uppercase letter.';
    if (!/[0-9]/.test(password))          return 'Password must contain at least one number.';
    return null; // valid
}

// ── ADMIN CHECK ───────────────────────────────────────────────────────────────
const ADMIN_EMAIL = 'yash.hooda6@gmail.com';

export function isAdminEmail(email) {
    return email?.toLowerCase().trim() === ADMIN_EMAIL;
}

// ── ADMIN REQUEST CHECK (Dec 27, 2026) ────────────────────────────────────────
// The one server-side test for "this request comes from Yash's admin account".
// Admin skips every usage limit (message caps, rate limits, image/video caps,
// VPN checks, strikes/suspensions); it still gets only the 9 allowed models.
// A request counts as admin only when:
//   - it carries a JWT signed with JWT_SECRET whose email is the admin email
//     (or whose plan is 'admin', which only login issues, and only to that email), or
//   - its adminPassword matches ADMIN_PASSWORD (timing-safe).
// Nothing a visitor can set without the JWT secret or the admin password.
export function isAdminUser(authUser) {
    return !!authUser && (authUser.plan === 'admin' || isAdminEmail(authUser.email));
}

export function adminPasswordOk(pw) {
    const real = process.env.ADMIN_PASSWORD;
    if (!real || typeof pw !== 'string' || !pw) return false;
    const a = Buffer.from(pw);
    const b = Buffer.from(real);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// authUser is optional: pass it when the route already has it, else the JWT is read here.
export function isAdminRequest(req, authUser) {
    let user = authUser;
    if (user === undefined) {
        try { user = getAuthUser(req); } catch { user = null; }
    }
    return adminPasswordOk(req?.body?.adminPassword) || isAdminUser(user);
}
