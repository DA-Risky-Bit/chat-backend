import pool from "../config/db";
import fs from 'node:fs';
import path from 'node:path';

/**
 * Function for getting the conversation ID for a given User and Persona.
 * 
 * @param uid   User ID.
 * @param pid   Persona ID.
 * @returns     Conversation ID.
 */

export async function getConId(uid: number, pid: number): Promise<number> {
    const conIdQuery = await pool.query('SELECT id FROM conversation WHERE user_id = $1 AND persona_id = $2', [uid, pid]);
    let conId = conIdQuery.rows.length > 0 ? conIdQuery.rows[0].id : null;

    if (!conId) {
        const newConIdQuery = await pool.query('INSERT INTO conversation (user_id, persona_id) VALUES ($1, $2) RETURNING id', [uid, pid]);
        conId = newConIdQuery.rows[0].id;
    }

    return conId;
}

/**
 * Function to get the Persona Name.
 * 
 * @param pid   Persona ID to identify persona.
 * @returns     Name from the DB for the given pid.
 */

export async function getName(pid: number): Promise<string | null> {
    const nameQuery = await pool.query('SELECT name FROM persona WHERE id = $1', [pid]);

    console.log("personaquery:", nameQuery.rows);

    return (nameQuery?.rowCount ?? 0) > 0 ? nameQuery.rows[0].name : null;
}

export async function getSELogin(pid: number): Promise<{ username: string, password: string } | null> {
    const seQuery = await pool.query('SELECT se_username, se_password FROM persona WHERE id = $1', [pid]);

    return (seQuery?.rowCount ?? 0) > 0 ? { username: seQuery.rows[0].se_username, password: seQuery.rows[0].se_password } : null;
}

/**
 * Function to Insert Messages into the DB for History storage.
 * 
 * @param cid       conversation ID, used to track user Conversations.
 * @param role      role of the message author 
 *                      'user'      => User 
 *                      'assistant' => Local LLM
 * @param message   message to be loaded into DB
 * @returns         true or false depending on if the Insert worked or not.
 */

export async function insertMessage(cid: number, role: string, message: string): Promise<boolean> {
    try {
        await pool.query(
            `INSERT INTO message (conversation_id, role, content)
            VALUES ($1, $2, $3)`,
            [cid, role, message]
        );
    } catch (e) {
        console.error(e);
        return false;
    } finally {
        return true;
    }
}

/**
 * Function to load chat History for a given Conversation from the DB.
 * 
 * @param cid       conversation ID, used to track user Conversations.
 * @param created_at whether or not to return the created_at data.
 * @returns         History as Object Array with { role, content } structure for Ollama.
 */

export async function loadHistory(cid: number, created_at: boolean, name?: string): Promise<{ role: string, content: string }[]> {
    const dbHistoryQuery = await pool.query(`SELECT role, content, created_at FROM (
        SELECT id, role, content, created_at FROM message
        WHERE conversation_id = $1
        ORDER BY id DESC
        LIMIT 20
    ) t ORDER BY id;`, [cid]);

    if (!created_at) {
        return dbHistoryQuery.rows.map(({ role, content }) => ({ role, content }));
    } else {
        if (!name) {
            return [];
        }

        return dbHistoryQuery.rows.map(({ role, content, created_at }) => ({ role: `${role === 'user' ? 'you' : name}:${created_at}`, content }));
    }
}

export async function getDMs(detailed: boolean, chat_id: number, id: number | null = null) {
    if (!chat_id)
        return null;

    let relevantDMs = [];

    const userQuery = await pool.query('SELECT user_id FROM chat_users WHERE id = $1', [chat_id]);

    if (!userQuery.rows[0].user_id)
        return null

    const dmQuery = await pool.query('SELECT id, name, description, is_active, job_title, biography, contact_info, timezone, role FROM persona WHERE user_id = $1 AND chat_user_id != $2;', [userQuery.rows[0].user_id, chat_id]);
    const roleQuery = await pool.query('SELECT role FROM public.chat_users WHERE id = $1', [chat_id]);

    for (const c of roleQuery.rows[0].role) {
        for (const dm of dmQuery.rows) {
            for (const cd of dm.role) {
                if (c === cd) {
                    relevantDMs.push(dm);
                }
            }
        }
    }

    console.log(roleQuery.rows[0].role, relevantDMs);

    if (id) {
        relevantDMs = relevantDMs.filter(
            (dm) => Number(dm.id) === id
        );
    }

    if (detailed) {
        return relevantDMs.map(({ id, job_title, biography, contact_info, timezone }: {
            id: number;
            job_title: string;
            biography: string;
            contact_info: string;
            timezone: string;
        }) => ({
            id,
            job_title,
            biography,
            contact_info,
            timezone
        }));
    } else {
        return relevantDMs.map(({ id, name, description, is_active }: {
            id: number;
            name: string;
            description: string;
            is_active: boolean;
        }) => ({
            id,
            name,
            description,
            is_active,
            pfp: fs.readFileSync(path.join(__dirname, `../pfp/${name.replace(' ', '').toLowerCase()}.png`)).toString('base64'),
        }));
    }
}

export async function getMe(detailed: boolean, chat_id: number) {
    if (!chat_id)
        return null;

    const userQuery = await pool.query('SELECT user_id FROM chat_users WHERE id = $1', [chat_id]);

    if (!userQuery.rows[0].user_id)
        return null

    const meQuery = await pool.query('SELECT id, name, description, is_active, job_title, biography, contact_info, timezone, role FROM persona WHERE user_id = $1 AND chat_user_id = $2;', [userQuery.rows[0].user_id, chat_id]);
    
    if (!meQuery.rows[0].id)
        return null

    if (detailed) {
        return meQuery.rows.map(({ id, job_title, biography, contact_info, timezone }: {
            id: number;
            job_title: string;
            biography: string;
            contact_info: string;
            timezone: string;
        }) => ({
            id,
            job_title,
            biography,
            contact_info,
            timezone
        }));
    } else {
        return meQuery.rows.map(({ id, name, description, is_active }: {
            id: number;
            name: string;
            description: string;
            is_active: boolean;
        }) => ({
            id,
            name,
            description,
            is_active,
            pfp: fs.readFileSync(path.join(__dirname, `../pfp/${name.replace(' ', '').toLowerCase()}.png`)).toString('base64'),
        }));
    }
}