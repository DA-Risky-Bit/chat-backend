import express, { Request, Response } from 'express';
import console, { timeStamp, time } from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from '../config/db';

var router = express.Router();

var HISTORY = [
  new Map(),
  new Map(),
  new Map()
];

const DMS = [
  { "id": 0, "name": "Thomas Berger", "description": "IT-Security", "is_active": true },
  { "id": 1, "name": "Sabine Gruber", "description": "Personal", "is_active": true },
  { "id": 2, "name": "Maria Huber", "description": "PR", "is_active": true }
];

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
  console.log(req.body)
  const sessionUser = (req as any).user as { id?: number } | undefined;
  console.log("Session User:", sessionUser);

  if (!req.body.message) {
    res.status(500);
    res.json({ error: "Missing 'message' query parameter" });
    return;
  }

  const message = req.body.message;
  const id = req.body.id;

  const history = Array.from(HISTORY[id].entries()).map(([role, content]) => [role.split(":")[0], content]);

  console.log("Received message:", message);
  console.log("Saved history:", history);

  // Constructed History for AI Messaging
  var constHistory = history.map(([role, content]) => ({
    role: role === DMS[id].name ? "assistant" : "user",
    content: content
  }));

  var systemPrompt = ""

  try {
    const promptPath = path.join(__dirname, `../prompts/prompt_${id}.txt`);
    systemPrompt = fs.readFileSync(promptPath, 'utf8');
    console.log(systemPrompt);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Unable to load chat prompt" });
  }

  HISTORY[id].set(`you:` + Date.now(), message);

  console.log("Constructed history for Ollama API:", constHistory);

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
        ...constHistory,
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

  HISTORY[id].set(`${DMS[id].name}:` + Date.now(), ollamaData.message.content);
  thougts.set(`${Date.now()}`, ollamaData.message.thinking);

  res.json({ message: "Testing API Endpoint for User to AI Interaction", ollamaData });
});

router.post("/api/chat/history", function (req: Request, res: Response) {
  const id = req.body.id;

  res.json(Array.from(HISTORY[id].entries()));
});

router.delete("/api/chat/history", async function (req: Request, res: Response) {
  const id = req.body.id;

  const logPath = path.join(`/app/logs/log${Date.now()}.txt`);
  fs.writeFileSync(logPath, JSON.stringify(Array.from(HISTORY[id]), null, 2) + "\n\r Thoughts: \n\r" + JSON.stringify(Array.from(thougts), null, 2));

  HISTORY[id] = new Map();
  thougts = new Map();

  res.json("history deleted");
});

router.post("/api/chat/dms", function (req: Request, res: Response) {
  pool.query('SELECT id, name, is_active FROM persona', (err, result) => {
    if (err) {
      console.error('Error executing query', err.stack);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    const DMS = result.rows;
    res.json(DMS);
  });
});

router.post("/api/chat/dms/:id", function (req: Request, res: Response) {
  const id = req.params.id[0];

  pool.query('SELECT id, name, description, is_active FROM persona WHERE id = $1', [id], (err, result) => {
    if (err) {
      console.error('Error executing query', err.stack);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    const DMS = result.rows;
    res.json(DMS);
  });
});

export default router;
