const express = require('express');
const router = express.Router();
const { query, withTransaction } = require('../config/db');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { body, validationResult } = require('express-validator');

// All admin routes require auth + admin
router.use(authenticate, requireAdmin);

// GET /api/admin/dashboard
router.get('/dashboard', async (req, res) => {
  const stats = await query(`
    SELECT
      (SELECT COUNT(*) FROM users) as total_users,
      (SELECT COUNT(*) FROM users WHERE created_at > NOW() - INTERVAL '24 hours') as new_users_today,
      (SELECT COUNT(*) FROM games) as total_games,
      (SELECT COUNT(*) FROM games WHERE status = 'LIVE') as live_games,
      (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE type = 'DEPOSIT' AND status = 'SUCCESS') as total_deposits,
      (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE type = 'WITHDRAWAL' AND status = 'SUCCESS') as total_withdrawals,
      (SELECT COUNT(*) FROM questions WHERE is_active = TRUE) as active_questions,
      (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE type = 'PLATFORM_FEE' AND status = 'SUCCESS') as platform_revenue
  `);
  res.json(stats.rows[0]);
});

// GET /api/admin/users
router.get('/users', async (req, res) => {
  const { page = 1, limit = 50, search } = req.query;
  const offset = (page - 1) * limit;

  let whereClause = '';
  const params = [limit, offset];

  if (search) {
    whereClause = `WHERE phone LIKE $3 OR name ILIKE $4`;
    params.push(`%${search}%`, `%${search}%`);
  }

  const result = await query(`
    SELECT id, phone, name, email, wallet_balance, total_games, total_wins, 
           total_winnings, is_blocked, is_admin, kyc_verified, created_at
    FROM users ${whereClause}
    ORDER BY created_at DESC
    LIMIT $1 OFFSET $2
  `, params);

  res.json(result.rows);
});

// PATCH /api/admin/users/:id/block
router.patch('/users/:id/block', async (req, res) => {
  const { id } = req.params;
  const { blocked } = req.body;

  if (id === req.user.id) {
    return res.status(400).json({ error: 'Cannot block yourself' });
  }

  await query('UPDATE users SET is_blocked = $1 WHERE id = $2', [blocked, id]);
  res.json({ success: true, message: blocked ? 'User blocked' : 'User unblocked' });
});

// GET /api/admin/questions
router.get('/questions', async (req, res) => {
  const result = await query(`
    SELECT q.*, u.name as created_by_name 
    FROM questions q
    LEFT JOIN users u ON q.created_by = u.id
    ORDER BY q.created_at DESC
    LIMIT 100
  `);
  res.json(result.rows);
});

// POST /api/admin/questions
router.post('/questions', [
  body('question_text').trim().notEmpty().isLength({ min: 10 }),
  body('option_a').trim().notEmpty(),
  body('option_b').trim().notEmpty(),
  body('option_c').trim().notEmpty(),
  body('option_d').trim().notEmpty(),
  body('correct_option').isIn(['A', 'B', 'C', 'D']),
  body('category').optional().trim(),
  body('difficulty').optional().isIn(['easy', 'medium', 'hard'])
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { question_text, option_a, option_b, option_c, option_d, correct_option, category, difficulty } = req.body;

  const result = await query(
    `INSERT INTO questions (question_text, option_a, option_b, option_c, option_d, correct_option, category, difficulty, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [question_text, option_a, option_b, option_c, option_d, correct_option, category || 'general', difficulty || 'medium', req.user.id]
  );

  res.status(201).json(result.rows[0]);
});

// POST /api/admin/questions/bulk
router.post('/questions/bulk', async (req, res) => {
  const { questions } = req.body;
  if (!Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ error: 'Questions array required' });
  }

  let inserted = 0;
  for (const q of questions) {
    try {
      await query(
        'INSERT INTO questions (question_text, option_a, option_b, option_c, option_d, correct_option, category, difficulty, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [q.question_text, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_option, q.category || 'general', q.difficulty || 'medium', req.user.id]
      );
      inserted++;
    } catch {}
  }

  res.json({ success: true, inserted });
});

// POST /api/admin/games - Create game
router.post('/games', [
  body('title').trim().notEmpty().isLength({ min: 5, max: 200 }),
  body('entry_fee').isFloat({ min: 10 }),
  body('max_players').isInt({ min: 2, max: 10000 }),
  body('starts_at').isISO8601()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { title, entry_fee, max_players, starts_at } = req.body;

  const result = await query(
    `INSERT INTO games (title, entry_fee, max_players, starts_at, created_by, status)
     VALUES ($1, $2, $3, $4, $5, 'WAITING') RETURNING *`,
    [title, entry_fee, max_players, starts_at, req.user.id]
  );

  res.status(201).json(result.rows[0]);
});

// POST /api/admin/games/:id/start - Start a game
router.post('/games/:id/start', async (req, res) => {
  const { id } = req.params;

  // Get random 10 questions
  const questionsResult = await query(
    'SELECT id FROM questions WHERE is_active = TRUE ORDER BY RANDOM() LIMIT 10'
  );

  if (questionsResult.rows.length < 10) {
    return res.status(400).json({ error: 'Not enough questions available (need at least 10)' });
  }

  const questionIds = questionsResult.rows.map(q => q.id);

  await query(
    'UPDATE games SET status = $1, question_ids = $2, updated_at = NOW() WHERE id = $3',
    ['LIVE', questionIds, id]
  );

  // Notify via socket
  const io = req.app.get('io');
  if (io) {
    io.to(`game:${id}`).emit('game_started', { gameId: id, questionIds });
    io.emit('game_status_change', { gameId: id, status: 'LIVE' });
  }

  res.json({ success: true, message: 'Game started', question_ids: questionIds });
});

// POST /api/admin/games/:id/end - End a game and calculate results
router.post('/games/:id/end', async (req, res) => {
  const { id: gameId } = req.params;

  await withTransaction(async (client) => {
    // Get all participants with scores
    const participants = await client.query(`
      SELECT gp.*, u.id as uid
      FROM game_participants gp
      JOIN users u ON gp.user_id = u.id
      WHERE gp.game_id = $1 AND gp.payment_status = 'PAID'
      ORDER BY gp.score DESC, gp.time_taken ASC
    `, [gameId]);

    const game = await client.query('SELECT * FROM games WHERE id = $1', [gameId]);
    const prizePool = parseFloat(game.rows[0].prize_pool);

    // Assign ranks
    let rank = 1;
    const winnerDistribution = calculatePrizes(participants.rows.length, prizePool);

    for (const p of participants.rows) {
      const winnings = winnerDistribution[rank - 1] || 0;
      
      await client.query(
        'UPDATE game_participants SET rank = $1, winnings = $2 WHERE game_id = $3 AND user_id = $4',
        [rank, winnings, gameId, p.user_id]
      );

      if (winnings > 0) {
        // Credit wallet
        await client.query(
          'UPDATE users SET wallet_balance = wallet_balance + $1, total_wins = total_wins + 1, total_winnings = total_winnings + $1 WHERE id = $2',
          [winnings, p.user_id]
        );

        // Record transaction
        await client.query(
          'INSERT INTO transactions (user_id, type, amount, status, reference_id, note) VALUES ($1, $2, $3, $4, $5, $6)',
          [p.user_id, 'GAME_WIN', winnings, 'SUCCESS', gameId, `Prize for rank #${rank} in game`]
        );
      }

      rank++;
    }

    // End game
    const winnerId = participants.rows[0]?.user_id;
    await client.query(
      'UPDATE games SET status = $1, ended_at = NOW(), winner_id = $2 WHERE id = $3',
      ['ENDED', winnerId, gameId]
    );

    // Notify via socket
    const io = req.app.get('io');
    if (io) {
      io.to(`game:${gameId}`).emit('game_ended', { gameId, winnerId });
      io.emit('game_status_change', { gameId, status: 'ENDED' });
    }

    res.json({ success: true, message: 'Game ended and prizes distributed' });
  });
});

// Prize distribution logic
function calculatePrizes(playerCount, prizePool) {
  if (playerCount === 1) return [prizePool];
  if (playerCount <= 5) return [prizePool * 0.7, prizePool * 0.3];
  if (playerCount <= 20) return [prizePool * 0.5, prizePool * 0.3, prizePool * 0.2];
  if (playerCount <= 100) {
    const top10 = Math.floor(playerCount * 0.1);
    const perWinner = prizePool / top10;
    return Array(top10).fill(perWinner);
  }
  // Large games - top 20%
  const topN = Math.floor(playerCount * 0.2);
  const perWinner = prizePool / topN;
  return Array(topN).fill(perWinner);
}

// GET /api/admin/games - List all games
router.get('/games', async (req, res) => {
  const result = await query(`
    SELECT g.*, 
      COUNT(gp.id) as participant_count,
      u.name as created_by_name
    FROM games g
    LEFT JOIN game_participants gp ON g.id = gp.game_id AND gp.payment_status = 'PAID'
    LEFT JOIN users u ON g.created_by = u.id
    GROUP BY g.id, u.name
    ORDER BY g.created_at DESC
    LIMIT 100
  `);
  res.json(result.rows);
});

module.exports = router;
