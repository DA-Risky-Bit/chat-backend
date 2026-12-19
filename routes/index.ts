import express, { Request, Response } from 'express';
import console, { timeStamp, time, log } from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import pool from '../config/db';
import { checkLoggedIn, login } from '../controllers/auth';
import { Ollama } from 'ollama';
import { getConId, getName, insertMessage, loadHistory } from '../services/db';

const ollama = new Ollama({
  host: 'http://ollama:11434',
});
const MODEL = 'rb_qwen';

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
  const chatUser = (req as any).chat_user as { id: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  if (!req.body.message) {
    res.status(500);
    res.json({ error: "Missing 'message' parameter" });
    return;
  }

  // load constants for future use
  const message = req.body.message;
  const persona_id = Number(req.body.id);
  if (!Number.isInteger(persona_id) || persona_id <= 0) {
    res.status(400);
    res.json({ error: "Invalid persona ID" });
    return;
  }

  const name = await getName(persona_id);

  if (!name) {
    res.status(404);
    res.json({ error: "Persona not found" });
    return;
  }

  const conId = await getConId(chatUser.id, persona_id);

  const dbHistory = await loadHistory(conId, false);

  var systemPrompt = ""

  try {
    /*
    Systemprompts created using Claude Opus 5.5
    Bitte gib mir für eine der Personen im Szenario eine Systemprompt, und erstelle eine Kopie des Modelfiles, worin das Model auf das Szenario angepasst wird.
    */
    const promptPath = path.join(__dirname, `../prompts/prompt_${persona_id}.txt`);
    systemPrompt = fs.readFileSync(promptPath, 'utf8');

    if (systemPrompt.includes("<SYSTEM_USERNAME>") && systemPrompt.includes("<SYSTEM_PASSWORD>")) {
      systemPrompt.replace("<SYSTEM_USERNAME>", "REPLACE ME");
      systemPrompt.replace("<SYSTEM_USERNAME>", "REPLACE ME");
    }

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Unable to load chat prompt" });
  }

  if (!insertMessage(conId, 'user', message)) {
    return res.status(500).json({ error: "Unable to load message into history" });
  }

  const ollamaData = await ollama.chat({
    model: MODEL,
    stream: false,
    messages: [
      { role: "system", content: systemPrompt },
      ...dbHistory,
      { role: "user", content: message }
    ]
  });

  console.log(ollamaData);

  if (!insertMessage(conId, 'assistant', ollamaData.message.content)) {
    return res.status(500).json({ error: "Unable to load answer into history" });
  }

  thougts.set(`${Date.now()}`, ollamaData.message.thinking);

  res.json({ ollamaData });
});

router.post("/api/chat/history", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  const persona_id = Number(req.body.id);
  if (!Number.isInteger(persona_id) || persona_id <= 0) {
    res.status(400);
    res.json({ error: "Invalid persona ID" });
    return;
  }

  const name = await getName(persona_id);

  if (!name) {
    res.status(404);
    res.json({ error: "Persona not found" });
    return;
  }

  const conId = await getConId(chatUser.id, persona_id);

  const dbHistory = await loadHistory(conId, true, name);

  res.json(Array.from(dbHistory));
});

router.delete("/api/chat/history", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  const persona_id = Number(req.body.id);
  if (!Number.isInteger(persona_id) || persona_id <= 0) {
    res.status(400);
    res.json({ error: "Invalid persona ID" });
    return;
  }

  const name = await getName(persona_id);

  if (!name) {
    res.status(404);
    res.json({ error: "Persona not found" });
    return;
  }

  const conId = await getConId(chatUser.id, persona_id);

  const dbHistory = await loadHistory(conId, true, name);

  const logPath = path.join(`/app/logs/log${Date.now()}.txt`);
  fs.writeFileSync(logPath, JSON.stringify(Array.from(dbHistory), null, 2) + "\n\r Thoughts: \n\r" + JSON.stringify(Array.from(thougts), null, 2));

  await pool.query('DELETE FROM message WHERE conversation_id IN (SELECT id FROM conversation WHERE persona_id = $1 AND user_id = $2)', [persona_id, chatUser?.id]);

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
  const id = req.params.id;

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
  const id = req.params.id;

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
