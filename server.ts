import { createHash, randomUUID } from 'node:crypto';
import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

import { CONFIG } from './server/config.js';
import { taskRouter } from './server/orchestrator/taskRouter.js';
import { DocumentInputError, documentExtractor } from './server/rag/extractor.js';
import { documentChunker } from './server/rag/chunker.js';
import { vectorStore } from './server/rag/vectorStore.js';
import { ragPipeline } from './server/rag/ragPipeline.js';
import { storage } from './server/storage/db.js';
import { checkOrigin, loadWorkspace, proxyAuth, proxyService, quota } from './server/auth/gateway.js';
import {MediaUnavailable,ocrEnabled} from './server/rag/media.js';
import { beginIndex, readIndex } from './server/rag/indexProgress.js';
import { grade, publicQuiz } from './server/workflows/practice.js';
import { academicRoutes } from './server/workflows/academicRoutes.js';
import { currentWorkspace } from './server/storage/workspace.js';
import { studyMaterialService } from './server/workflows/studyMaterialService.js';
import { reviewService } from './server/workflows/reviewService.js';
import { comparisonService } from './server/workflows/comparisonService.js';
import { analyticsService } from './server/workflows/analyticsService.js';
import { studyPlannerService } from './server/workflows/studyPlannerService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.disable('x-powered-by');
const trustedProxy = process.env.COGNIFY_TRUST_PROXY;
if (trustedProxy) app.set('trust proxy', trustedProxy.split(',').map((entry) => entry.trim()));
app.use((_req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use('/api', (req,res,next)=>{
  res.once('finish',()=>{
    if(res.statusCode>=400) console.warn(JSON.stringify({event:'http_error',route:typeof req.route?.path==='string'?req.route.path:'unmatched',method:req.method,status:res.statusCode}));
  });
  next();
},checkOrigin);
app.use('/api/auth', express.json({ limit: '8kb' }), proxyAuth);
app.use('/api/service', express.json({limit:'24kb'}), proxyService);
app.use('/api', quota, loadWorkspace, express.json({ limit: '2mb' }));

app.use('/api', academicRoutes);

const uploadMiB = Number(process.env.COGNIFY_UPLOAD_MIB ?? 25);
if (!Number.isInteger(uploadMiB) || uploadMiB < 1 || uploadMiB > 25) throw Error('COGNIFY_UPLOAD_MIB must be between 1 and 25.');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: uploadMiB * 1024 * 1024, files: 1, fields: 0 },
});

function getAuthUser(_req: Request) {
  return currentWorkspace().user;
}

function ownsDocument(req: Request, documentId: string): boolean {
  return storage.getDocuments(getAuthUser(req).id).some((doc) => doc.id === documentId);
}

app.get('/api/diagnostics', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const diagnostics = (await taskRouter.getDiagnostics()).map(({ lastError, ...provider }) => provider);
    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      user,
      providers: diagnostics,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.get('/api/documents/capabilities',(_req,res)=>res.json({ocr:ocrEnabled,audio:Boolean(CONFIG.groq.apiKey),maxMiB:uploadMiB}));
app.get('/api/documents', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  const docs = storage.getDocuments(user?.id);
  res.json({ success: true, accountId: user.id, documents: docs, totalChunks: vectorStore.getAllChunks().length });
});

app.get('/api/documents/progress/:id', readIndex);
app.post('/api/documents/upload', beginIndex, upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded.' });
    }

    const user = getAuthUser(req);
    const { originalname, buffer, size } = req.file;

    const sha256 = createHash('sha256').update(buffer).digest('hex');
    if (storage.getDocuments().some(d => d.sha256 === sha256)) return res.status(409).json({error:'This document is already indexed.'});
    const extracted = await documentExtractor.extract(buffer, originalname);
    const docId = randomUUID();

    const chunks = documentChunker.chunkDocument(extracted, docId);
    if (chunks.length > 600) return res.status(413).json({error:'Split long documents into smaller files.'});
    const job = res.locals.indexJob;
    if (job) Object.assign(job,{stage:'indexing',total:chunks.length});
    await vectorStore.addChunks(chunks, indexed => {if(job) job.indexed = indexed;});
    if (job) job.stage = 'saving';

    const metadata = {
      id: docId,
      userId: user.id,
      sha256,
      title: extracted.title,
      fileName: originalname,
      fileType: extracted.fileType,
      fileSizeBytes: size,
      uploadedAt: new Date().toISOString(),
      totalChunks: chunks.length,
      totalCharacters: extracted.totalCharacters,
      pageOrSlideCount: extracted.totalCount,
    };

    storage.addDocument(metadata);

    res.json({
      success: true,
      document: metadata,
      chunksCreated: chunks.length,
    });
  } catch (err: any) {
    if (err instanceof MediaUnavailable) return res.status(503).json({error:err.message});
    if (err instanceof DocumentInputError) return res.status(422).json({error:err.message});
    console.error('Document ingestion failed');
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/documents/text', beginIndex, async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { title, text } = req.body;
    if (typeof text !== "string" || !text.trim() || text.length > 150000 ||
        (title !== undefined && (typeof title !== "string" || title.length > 200))) {
      return res.status(400).json({ success: false, error: 'Enter up to 150,000 characters of text and a title of up to 200 characters.' });
    }

    const docTitle = title?.trim() || 'Pasted Academic Notes';
    const buffer = Buffer.from(text, 'utf-8');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    if (storage.getDocuments().some(d => d.sha256 === sha256)) return res.status(409).json({error:'This document is already indexed.'});
    const extracted = documentExtractor.extractTxt(buffer, `${docTitle}.txt`);

    const docId = randomUUID();
    const chunks = documentChunker.chunkDocument(extracted, docId);
    if (chunks.length > 600) return res.status(413).json({error:'Split long documents into smaller files.'});
    const job = res.locals.indexJob;
    if (job) Object.assign(job,{stage:'indexing',total:chunks.length});
    await vectorStore.addChunks(chunks, indexed => {if(job) job.indexed = indexed;});
    if (job) job.stage = 'saving';

    const metadata = {
      id: docId,
      userId: user.id,
      sha256,
      title: docTitle,
      fileName: `${docTitle}.txt`,
      fileType: extracted.fileType,
      fileSizeBytes: buffer.length,
      uploadedAt: new Date().toISOString(),
      totalChunks: chunks.length,
      totalCharacters: extracted.totalCharacters,
      pageOrSlideCount: extracted.totalCount,
    };

    storage.addDocument(metadata);

    res.json({
      success: true,
      document: metadata,
      chunksCreated: chunks.length,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.delete('/api/documents/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  if (!ownsDocument(req, id)) {
    return res.status(404).json({ success: false, error: 'Document not found.' });
  }
  storage.removeDocument(id);
  vectorStore.removeDocument(id);
  res.json({ success: true, message: `Document ${id} and associated chunks deleted.` });
});

// 3. MULTI-LLM WORKFLOWS
// ----------------------------------------------------

// Workflow A: Grounded Academic Tutor (Gemini / Cognify Curriculum)
app.post('/api/tutor/ask', async (req, res) => {
  const {question, documentIdFilter, preferredProvider = 'gemini', history} = req.body;
  if (documentIdFilter && !ownsDocument(req, documentIdFilter)) return res.status(404).json({error:'Document not found.'});
  if (typeof question !== 'string' || !question.trim() || question.length > 4000 ||
      !['gemini','gemini-lite','groq','cognify-curriculum'].includes(preferredProvider) ||
      (history !== undefined && (typeof history !== 'string' || history.length > 6000))) return res.status(400).json({error:'Invalid tutor request.'});
  const streaming = req.headers.accept === 'application/x-ndjson';
  const stop = new AbortController();
  res.once('close', () => stop.abort());
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(65000)]);
  const send = (event: object) => {if (!res.destroyed) res.write(JSON.stringify(event) + '\n');};
  if (streaming) {res.type('application/x-ndjson'); res.setHeader('X-Accel-Buffering','no'); res.flushHeaders();}
  try {
    const data = await ragPipeline.answerGroundedQuestion(question,{documentIdFilter,preferredProvider,history,signal,
      onDelta:streaming ? text => send({type:'delta',text}) : undefined});
    if (streaming) {send({type:'done',data}); res.end();}
    else res.json({success:true,data});
  } catch {
    const error = 'The selected model could not return a grounded answer. Retry or choose another model.';
    if (streaming) {send({type:'error',error}); res.end();}
    else res.status(503).json({error});
  }
});

// Workflow B: Study Material Generation (Gemini / Cognify Curriculum)
app.post('/api/study/summary', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const userDocs = storage.getDocuments(user?.id);
    const targetDocId = documentId || (userDocs.length > 0 ? userDocs[0].id : undefined);

    const summary = await studyMaterialService.generateSummary(targetDocId);
    if (targetDocId) {
      storage.saveStudyMaterial(targetDocId, 'summary', summary);
    }
    res.json({ success: true, data: summary });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/study/flashcards', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId, count } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const userDocs = storage.getDocuments(user?.id);
    const targetDocId = documentId || (userDocs.length > 0 ? userDocs[0].id : undefined);

    const flashcards = await studyMaterialService.generateFlashcards(targetDocId, count || 6);
    const deckId = targetDocId && storage.saveStudyMaterial(targetDocId, 'flashcards', flashcards);
    res.json({ success: true, data: flashcards, deckId });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/study/quiz', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId, count } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const targetDocumentId = documentId || storage.getDocuments(user.id).find((doc) => doc.userId === user.id)?.id;
    const doc = storage.getDocuments().find(d => d.id === targetDocumentId);
    if (!doc) return res.status(400).json({error: 'Upload a document first.'});
    const size = count ?? 5;
    if (!Number.isInteger(size) || size < 1 || size > 15) return res.status(400).json({error: 'Choose 1–15 questions.'});
    const candidates = await studyMaterialService.generateQuiz(doc.id, Math.min(20, size + 3));
    const priorities = new Map(analyticsService.calculateTopicMastery(user.id).map(t => [t.topic, t.masteryPercentage]));
    const questions = candidates.sort((a, b) => (priorities.get(a.topicTag) ?? 60) - (priorities.get(b.topicTag) ?? 60)).slice(0, size);
    if (!questions.length) return res.status(422).json({error: 'Add more source material to generate a quiz.'});
    const quiz = { id: randomUUID(), documentId: doc.id, title: doc.title, questions, createdAt: new Date().toISOString() };
    const ws = currentWorkspace();
    (ws.data.quizzes ??= []).unshift(quiz);
    ws.dirty = true;
    res.json({ success: true, quizId: quiz.id, data: publicQuiz(quiz).questions });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// Workflow C: Academic Integrity & Content Review (Gemini Auditor)
app.post('/api/review/content', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { contentType, originalContent, sourceContext } = req.body;
    if (!originalContent) {
      return res.status(400).json({ success: false, error: 'originalContent is required for auditing.' });
    }

    const review = await reviewService.auditContent(
      {
        contentType: contentType || 'explanation',
        originalContent,
        sourceContext: sourceContext || 'Verified against uploaded course material database.',
      },
    );

    res.json({ success: true, data: review });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// Workflow D: Multi-Model Benchmark & Comparison
app.post('/api/models/compare', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { question, documentIdFilter } = req.body;
    if (documentIdFilter && !ownsDocument(req, documentIdFilter)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const targetDocumentId = documentIdFilter || storage.getDocuments(user.id).find((doc) => doc.userId === user.id)?.id;
    if (!question) {
      return res.status(400).json({ success: false, error: 'Question is required for comparison.' });
    }

    const comparison = await comparisonService.compareModels(question, targetDocumentId || '__no_document__');
    res.json({ success: true, data: comparison });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// ----------------------------------------------------
// 4. QUIZ SUBMISSION & LEARNING ANALYTICS
// ----------------------------------------------------

app.post('/api/quiz/submit', (req: Request, res: Response) => {
  const { quizId, answers } = req.body ?? {};
  const quiz = currentWorkspace().data.quizzes?.find(q => q.id === quizId);
  if (!quiz) return res.status(404).json({error: 'Quiz not found.'});
  const existing = storage.getQuizAttempts().find(a => a.quizId === quizId);
  try {
    const attempt = existing ?? grade(quiz, answers);
    if (!existing) storage.addQuizAttempt(attempt);
    res.json({success: true, data: attempt, questions: quiz.questions});
  } catch {
    res.status(400).json({error: 'Submit one valid choice for every question.'});
  }
});

app.get('/api/analytics/mastery', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  const masteries = analyticsService.calculateTopicMastery(user?.id);
  const stats = analyticsService.getOverallStatistics(user?.id);
  res.json({
    success: true,
    data: {
      topicMasteries: masteries,
      weakTopics: analyticsService.getWeakTopics(user?.id),
      overall: stats,
    },
  });
});

// ----------------------------------------------------
// 5. STUDY PLANNER (Workflow E)
// ----------------------------------------------------

app.post('/api/study-plan/generate', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { examDate, dailyAvailableHours, subjectGoal, timeZone } = req.body;
    if (!examDate) {
      return res.status(400).json({ success: false, error: 'examDate is required (YYYY-MM-DD).' });
    }
    if (timeZone !== undefined && (typeof timeZone !== 'string' || timeZone.length > 80)) {
      return res.status(400).json({ success: false, error: 'timeZone must be a valid IANA time-zone name.' });
    }

    const plan = await studyPlannerService.generatePlan({
      examDate,
      dailyAvailableHours: parseFloat(dailyAvailableHours) || 3,
      subjectGoal,
      timeZone,
    });
    plan.userId = user.id;

    res.json({ success: true, data: plan });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.get('/api/study-plans', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  res.json({ success: true, data: storage.getStudyPlans(user?.id) });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, error: 'API route not found.' });
});

app.use('/api', (error: { status?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
  const tooLarge = error.status === 413 || error.code === 'LIMIT_FILE_SIZE';
  const status = tooLarge ? 413 : error.status === 400 || error.code?.startsWith('LIMIT_') ? 400 : 500;
  res.status(status).json({ success: false, error: tooLarge ? 'Request is too large.' : 'Request could not be processed.' });
});

// ----------------------------------------------------
// VITE DEV SERVER / PRODUCTION STATIC SERVING
// ----------------------------------------------------

async function startServer() {
  const publicOrigin = process.env.COGNIFY_ORIGIN;
  if (!publicOrigin || (process.env.COGNIFY_GATEWAY_SECRET ?? '').length < 32) {
    throw new Error('Configure COGNIFY_ORIGIN and COGNIFY_GATEWAY_SECRET before starting Cognify.');
  }
  const parsedOrigin = new URL(publicOrigin);
  if (parsedOrigin.origin !== publicOrigin || (parsedOrigin.protocol !== 'https:' &&
      !(parsedOrigin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedOrigin.hostname)))) {
    throw new Error('COGNIFY_ORIGIN must be an HTTPS origin or local HTTP origin.');
  }
  const isProduction = process.env.NODE_ENV === 'production';
  const port = CONFIG.server.port;

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.info(JSON.stringify({event:"server_started",port}));
  });
}

if (process.env.COGNIFY_IMPORT_ONLY !== '1') {
  startServer().catch((err) => {
    console.error("Cognify server startup failed. Check the private environment configuration.");
    process.exit(1);
  });
}

export default app;
