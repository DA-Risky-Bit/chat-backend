import express, { Request, Response } from 'express';
import console, { timeStamp, time, log } from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import pool from '../config/db';
import { checkLoggedIn, login } from '../controllers/auth';

var router = express.Router();

// Debug for TOFT
var thougts = new Map();

/* GET Health check. */
router.get('/api/chat/', function (req: Request, res: Response) {
  res.json({ message: "Chat-Backend Running" });
});

/*

API request handler for handling Local LLM Messaging.

--  Inputs as URL Params
#   Message

History handling through 'backendHistory' variable
*/

router.post("/api/chat/sendMsg", async function (req: Request, res: Response) {
  const sessionUser = (req as any).chat_user as { id?: number } | undefined;

  console.log("chat_user:", sessionUser)

  if (!req.body.message) {
    res.status(500);
    res.json({ error: "Missing 'message' query parameter" });
    return;
  }

  const message = req.body.message;
  const persona_id = req.body.id;

  const conIdQuery = await pool.query('SELECT id FROM conversation WHERE user_id = $1 AND persona_id = $2', [sessionUser?.id, persona_id]);
  let conId = conIdQuery.rows.length > 0 ? conIdQuery.rows[0].id : null;

  if (!conId) {
    const newConIdQuery = await pool.query('INSERT INTO conversation (user_id, persona_id) VALUES ($1, $2) RETURNING id', [sessionUser?.id, persona_id]);
    conId = newConIdQuery.rows[0].id;
  }

  const nameQuery = await pool.query('SELECT name FROM persona WHERE id = $1', [persona_id]);
  const name = nameQuery.rows.length > 0 ? nameQuery.rows[0].name : null;

  if (!name) {
    res.status(500);
    res.json({ error: "Persona not found" });
    return;
  }

  const dbHistoryQuery = await pool.query(`SELECT role, content FROM (
        SELECT id, role, content FROM message
        WHERE conversation_id = $1
        ORDER BY id DESC
        LIMIT 20
    ) t ORDER BY id;`, [conId]);

  const dbHistory = dbHistoryQuery.rows.map(({ role, content }) => ({ role, content }));

  var systemPrompt = ""

  try {
    const promptPath = path.join(__dirname, `../prompts/prompt_${persona_id}.txt`);
    systemPrompt = fs.readFileSync(promptPath, 'utf8');
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Unable to load chat prompt" });
  }

  const result = await pool.query(
    `INSERT INTO message (conversation_id, role, content)
   VALUES ($1, $2, $3)
   RETURNING created_at`,
    [conId, 'user', message]
  );

  const createdAt = result.rows[0].created_at;

  const ollamaResponse = await fetch("http://ollama:11434/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "rb_qwen",
      stream: false,
      messages: [
        { role: "system", content: systemPrompt },
        ...dbHistory,
        { role: "user", content: message }
      ]
    }),
  });

  const ollamaData = await ollamaResponse.json() as {
    message: {
      content: string;
      thinking?: string;
    };
  };

  const ollamaResult = await pool.query(
    `INSERT INTO message (conversation_id, role, content)
   VALUES ($1, $2, $3)
   RETURNING created_at`,
    [conId, 'assistant', ollamaData.message.content]
  );

  const ollamaCreatedAt = ollamaResult.rows[0].created_at;

  thougts.set(`${Date.now()}`, ollamaData.message.thinking);

  res.json({ ollamaData });
});

router.post("/api/chat/history", async function (req: Request, res: Response) {
  const sessionUser = (req as any).chat_user as { id?: number } | undefined;
  const persona_id = req.body.id;

  const nameQuery = await pool.query('SELECT name FROM persona WHERE id = $1', [persona_id]);
  const name = nameQuery.rows.length > 0 ? nameQuery.rows[0].name : null;

  const conIdQuery = await pool.query('SELECT id FROM conversation WHERE user_id = $1 AND persona_id = $2', [sessionUser?.id, persona_id]);
  let conId = conIdQuery.rows.length > 0 ? conIdQuery.rows[0].id : null;

  const dbHistoryQuery = await pool.query(`SELECT role, content, created_at FROM (
        SELECT id, role, content, created_at FROM message
        WHERE conversation_id = $1
        ORDER BY id DESC
        LIMIT 20
    ) t ORDER BY id;`, [conId]);

  const dbHistory = dbHistoryQuery.rows.map(row => [`${row.role === 'user' ? 'you' : name}:${row.created_at}`, row.content]);

  res.json(Array.from(dbHistory));
});

router.delete("/api/chat/history", async function (req: Request, res: Response) {
  const persona_id = req.body.chat_user;
  const sessionUser = (req as any).user as { id?: number } | undefined;

  const conIdQuery = await pool.query('SELECT id FROM conversation WHERE user_id = $1 AND persona_id = $2', [sessionUser?.id, persona_id]);
  let conId = conIdQuery.rows.length > 0 ? conIdQuery.rows[0].id : null;

  const dbHistoryQuery = await pool.query(`SELECT role, content, created_at FROM (
        SELECT id, role, content, created_at FROM message
        WHERE conversation_id = $1
        ORDER BY id DESC
        LIMIT 20
    ) t ORDER BY id;`, [conId]);

  const dbHistory = dbHistoryQuery.rows.map(row => [`${row.role}:${row.created_at}`, row.content]);

  const logPath = path.join(`/app/logs/log${Date.now()}.txt`);
  fs.writeFileSync(logPath, JSON.stringify(Array.from(dbHistory), null, 2) + "\n\r Thoughts: \n\r" + JSON.stringify(Array.from(thougts), null, 2));

  await pool.query('DELETE FROM message WHERE conversation_id IN (SELECT id FROM conversation WHERE persona_id = $1 AND user_id = $2)', [persona_id, sessionUser?.id]);

  thougts = new Map();

  res.json("history deleted");
});

router.post("/api/chat/dms", function (req: Request, res: Response) {
  pool.query('SELECT id, name, description, is_active FROM persona', (err, result) => {
    if (err) {
      console.error('Error executing query (SELECT PERSONA):', err.stack);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    const DMS = result.rows;

    res.json(DMS.map(({ id, name, description, is_active }) => ({
      id,
      name,
      description,
      is_active,
      pfp: fs.readFileSync(path.join(__dirname, `../pfp/${name.replace(' ', '_').toLowerCase()}.png`)).toString('base64'),
    })));
  });
});

router.post("/api/chat/dms/:id", function (req: Request, res: Response) {
  const id = req.params.id[0];

  pool.query('SELECT id, name, description, is_active FROM persona WHERE id = $1', [id], (err, result) => {
    if (err) {
      console.error('Error executing query (SELECT PERSONA BY ID):', err.stack);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    const DMS = result.rows;

    res.json(DMS.map(({ id, name, description, is_active }) => ({
      id,
      name,
      description,
      is_active,
      pfp: fs.readFileSync(path.join(__dirname, `../pfp/${name.replace(' ', '_').toLowerCase()}.png`)).toString('base64'),
    })));
  });
});

router.post("/api/chat/dms/details/:id", function (req: Request, res: Response) {
  const id = req.params.id[0];

  pool.query('SELECT id, job_title, biography, contact_info, timezone FROM persona WHERE id = $1', [id], (err, result) => {
    if (err) {
      console.error('Error executing query (SELECT PERSONA DETAILS BY ID):', err.stack);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    const DMS = result.rows;

    res.json(DMS.map(({ id, job_title, biography, contact_info, timezone }) => ({
      id,
      job_title,
      biography,
      contact_info,
      timezone
    })));
  });
});

router.post("/api/chat/login", login);

router.get("/api/chat/loggedIn", checkLoggedIn);

export default router;
