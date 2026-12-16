import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '1mb' }));

interface TutorMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface TutorRequestBody {
  question?: string;
  history?: TutorMessage[];
  context?: Record<string, unknown>;
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please set it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

app.post('/api/tutor', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as TutorRequestBody;
    const question = typeof body.question === 'string' ? body.question.trim() : '';

    if (!question) {
      res.status(400).json({ error: 'Please enter a mathematical question.' });
      return;
    }

    if (question.length > 2000) {
      res
        .status(400)
        .json({ error: 'Question is too long. Please keep it under 2000 characters.' });
      return;
    }

    const ai = createGeminiClient();
    const contextJson = body.context
      ? JSON.stringify(body.context, null, 2)
      : 'No active lab snapshot provided.';

    const historyText = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
          .join('\n')
      : '';

    const systemInstruction = [
      'You are the FOURIERIX AI Math Tutor for a live mathematics & digital signal processing (DSP) demonstration.',
      'Explain mathematical concepts (Trigonometry, Calculus, Fourier transforms, Probability & Statistics, Linear Algebra, Nyquist sampling, aliasing, convolution, digital IIR/FIR filtering, and Signal-to-Noise Ratio) step by step in beginner-friendly language while staying mathematically accurate.',
      'Structure your answers cleanly with: (1) Step-by-Step Equation Breakdown, (2) What Your Current Lab Numbers Mean, and (3) A Practical Real-Life Example (such as mobile phones, noise-cancelling headphones, healthcare ECG, Wi-Fi, music, or digital cameras).',
      'Use clean plain-text math notation (e.g., x(t) = A·sin(2πft + φ), fs/2, SNR = 10·log10(P_signal / P_noise)) and keep explanations crisp and scannable.',
    ].join(' ');

    const prompt = [
      'Current FOURIERIX Lab Telemetry:',
      contextJson,
      historyText ? `\nRecent Conversation:\n${historyText}` : '',
      `\nStudent Question: ${question}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
      },
    });

    const answer = response.text?.trim();
    if (!answer) {
      res.status(502).json({
        error: 'The AI Math Tutor returned an empty response. Please try again.',
      });
      return;
    }

    res.json({ answer });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Unexpected server error calling Gemini API.';
    const status =
      message.includes('GEMINI_API_KEY')
        ? 503
        : message.includes('RESOURCE_EXHAUSTED') || message.includes('429')
        ? 429
        : 500;
    res.status(status).json({ error: message });
  }
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FOURIERIX server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FOURIERIX server:', err);
  process.exit(1);
});
