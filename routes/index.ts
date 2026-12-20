import express, { Request, Response } from 'express';
import console, { timeStamp, time, log } from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import pool from '../config/db';
import { checkLoggedIn, login, logout } from '../controllers/auth';
import { Ollama } from 'ollama';
import { getConId, getDMs, getMe, getName, getSELogin, insertMessage, loadHistory } from '../services/db';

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
    const promptPath = path.join(__dirname, `../prompts/${name.toLowerCase().replace(" ", "")}.txt`);
    systemPrompt = fs.readFileSync(promptPath, 'utf8');

    if (systemPrompt.includes("<SYSTEM_USERNAME>") && systemPrompt.includes("<SYSTEM_PASSWORD>")) {
      const seLogin = await getSELogin(persona_id);

      if (!seLogin) {
        res.status(404);
        res.json({ error: "Persona Info not found" });
        return;
      }

      systemPrompt.replace("<SYSTEM_USERNAME>", seLogin.username);
      systemPrompt.replace("<SYSTEM_PASSWORD>", seLogin.password);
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

router.post("/api/chat/dms", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  res.json(await getDMs(false, chatUser?.id))
});

// The /me routes must come before the /:id routes, or Express matches "me" as an :id
router.post("/api/chat/dms/me", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  res.json(await getMe(false, chatUser?.id))
});

router.post("/api/chat/dms/details/me", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  res.json(await getMe(true, chatUser?.id))
});

router.post("/api/chat/dms/:id", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;
  const id = Number(req.params.id);

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  res.json(await getDMs(false, chatUser?.id, id))
});

router.post("/api/chat/dms/details/:id", async function (req: Request, res: Response) {
  const chatUser = (req as any).chat_user as { id?: number } | undefined;
  const id = Number(req.params.id);

  if (!chatUser?.id) {
    res.status(401);
    res.json({ error: "User ID missing" });
    return;
  }

  res.json(await getDMs(true, chatUser?.id, id))
});

router.post("/api/chat/login", login);

router.get("/api/chat/loggedIn", checkLoggedIn);

router.post("/api/chat/logout", logout);

export default router;
