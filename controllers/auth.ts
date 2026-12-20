import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import * as userService from "../services/user";
import { JWT_SECRET, SESSION_MS } from "../config/vars";
import app from "../app";

const cookieOpts = {
    httpOnly: true,
    secure: true,
    sameSite: "none" as const,
    path: "/",
    partitioned: true,
    domain: process.env.COOKIE_DOMAIN,
};

const issueSession = (res: Response, user: { id: number; email: string }) => {
    console.log("issueSession user:", user);
    if (user?.id == null) throw new Error("issueSession: user has no id");
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, {
        expiresIn: "24h",
    });
    res.cookie("chatty_session", token, { ...cookieOpts, maxAge: SESSION_MS });
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { email, password } = req.body;
        const app_user = (req as any).user;

        console.log(app_user);

        if (!email || !password) {
            return res.status(400).json({ message: "Email and password are required" });
        }

        const isValid = await userService.verifyPassword(email, password, app_user.id);
        if (!isValid) {
            return res.status(401).json({ message: "Invalid email or password" });
        }

        const user = await userService.getByEmail(email);
        if (!user) {
            return res.status(404).json({ message: "User account not found" });
        }

        issueSession(res, user);
        return res.status(200).json({ user });
    } catch (error) {
        // Pass unexpected/server errors to global middleware
        return next(error);
    }
};

export const logout = (_req: Request, res: Response) => {
    res.clearCookie("chatty_session", cookieOpts);
    return res.status(200).json({ message: "logged out" });
};

export const checkLoggedIn = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const chat_user = (req as any).chat_user;

        if (!chat_user) {
            return res.status(401).json({ 'message': 'not logged in' })
        }

        return res.status(200).json({ 'message': 'already logged in' });
    } catch (error) {
        // Pass unexpected/server errors to global middleware
        return next(error);
    }
};