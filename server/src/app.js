import cors from 'cors';
import express from 'express';
import { createWalletRouter } from './routes/walletRoutes.js';
import { AppError } from './utils/errors.js';

export function createApp(db) {
  const app = express();

  app.use(cors());
  app.use(express.json());

  // Handle malformed JSON payloads cleanly
  app.use((err, _req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'Malformed JSON request body.' },
      });
    }
    return next(err);
  });

  app.use('/api', createWalletRouter(db));

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Endpoint not found.' },
    });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
    }

    console.error('Unhandled server error:', err);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  return app;
}
